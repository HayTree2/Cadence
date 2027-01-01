// Keyless YouTube search, listings and stream resolution through yt-dlp, which is downloaded once
// and run per request. Nothing here needs a YouTube API key.
#include "engine.h"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <ctime>
#include <future>
#include <memory>
#include <mutex>
#include <thread>

static bool plain_id(const std::string &id) {
    return !id.empty() && std::all_of(id.begin(), id.end(), [](unsigned char c) { return isalnum(c) || c == '-' || c == '_'; });
}
static bool video_id(const std::string &id) { return id.size() == 11 && plain_id(id); }

// ---- yt-dlp ----------------------------------------------------------------------

/// Downloads yt-dlp once, and keeps it only if it matches the release checksum.
static fs::path install() {
    static std::mutex lock;
    std::lock_guard held(lock);
    const fs::path program = local() / "yt-dlp.exe";
    if (fs::exists(program)) return program;
    fs::create_directories(local());
    auto download = [](const std::string &name) {
        auto got = fetch({.url = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/" + name, .seconds = 300});
        if (got.status != 200) throw Fail("yt-dlp could not be downloaded (" + std::to_string(got.status) + ")");
        return got.body;
    };
    std::string expected;
    for (auto &line : split(download("SHA2-256SUMS"), '\n')) {
        const auto space = line.find(' ');
        if (space == line.npos) continue;
        const auto name = trim(line.substr(space));
        if (name == "yt-dlp.exe" || name == "*yt-dlp.exe") expected = line.substr(0, space);
    }
    if (expected.empty()) throw Fail("yt-dlp checksum missing");
    const std::string bytes = download("yt-dlp.exe");
    if (hex(digest(L"SHA256", bytes)) != expected) throw Fail("Downloaded yt-dlp failed its checksum");
    const fs::path part = local() / "yt-dlp.part";
    if (!write_file(part, bytes)) throw Fail("yt-dlp could not be saved");
    fs::rename(part, program);
    return program;
}

/// YouTube turns a connection away for a while, or a video is gone. Asking again changes neither.
bool youtube_bot_check(std::string_view why) {
    const std::string said = lower(std::string(why));
    return said.find("not a bot") != said.npos || said.find("captcha") != said.npos;
}
static bool gone(std::string_view why) {
    for (const char *sign : {"Private video", "has been removed", "been terminated", "available in your country"}) if (why.find(sign) != why.npos) return true;
    return false;
}

// yt-dlp needs about two seconds only to start. One is kept started, waiting to be told the next song.
struct Downloader {
    std::function<std::string(const std::string &)> call;
    std::shared_ptr<std::string> errors = std::make_shared<std::string>();
};
static std::mutex spare_lock;
static Downloader spare;
static fs::path cookies_file() { return local() / "youtube-cookies.txt"; }
static bool has_cookies() {
    std::error_code none;
    const auto file = cookies_file();
    return fs::exists(file, none) && fs::file_size(file, none) > 0;
}
static void add_cookies(std::vector<std::string> &args) {
    if (!has_cookies()) return;
    args.push_back("--cookies");
    args.push_back(narrow(cookies_file()));
}
static void forget_spare() {
    std::lock_guard held(spare_lock);
    spare = {};
}
static bool auth_cookies(const std::string &jar) {
    const bool login = jar.find("\tLOGIN_INFO\t") != std::string::npos;
    const bool sapisid = jar.find("\tSAPISID\t") != std::string::npos || jar.find("\t__Secure-3PAPISID\t") != std::string::npos || jar.find("\tSAPISID1P\t") != std::string::npos;
    return login && sapisid;
}

static std::string last_said(const std::string &errors) {
    auto lines = split(trim(errors), '\n');
    std::string last = trim(lines.back());
    return last.empty() ? "Command failed" : last;
}

/// Runs yt-dlp, updating an old release once when an ordinary failure might be its fault.
static Completed ask(const fs::path &program, std::vector<std::string> args, const std::string &target) {
    static std::atomic<bool> updated{false};
    for (const char *more : {"--socket-timeout", "20", "--encoding", "utf-8", "--"}) args.push_back(more);
    args.push_back(target);
    auto got = capture(program, args);
    if (got.ok || youtube_bot_check(got.errors) || gone(got.errors)) return got;
    // YouTube changes break old releases, so update once per session and retry.
    if (updated.exchange(true)) return got;
    { std::lock_guard held(spare_lock); spare = {}; }
    if (!capture(program, {"--ignore-config", "-U"}).ok) return got;
    return capture(program, args);
}

static std::string retrying(std::vector<std::string> args, const std::string &target) {
    const fs::path program = install();
    add_cookies(args);
    const auto got = ask(program, std::move(args), target);
    if (!got.ok) throw Fail(last_said(got.errors));
    return got.output;
}

static json listing(const std::string &target, int limit) {
    std::vector<std::string> args{"--ignore-config", "--flat-playlist", "-J", "--no-warnings"};
    if (limit) args.insert(args.end(), {"--playlist-end", std::to_string(limit)});
    return json::parse(retrying(args, target));
}
static uint64_t seconds(const json &value) { return value.is_number() ? (uint64_t)std::max(0., value.get<double>()) : 0; }

json youtube(const std::string &query, bool playlist) {
    if (playlist && !query.empty() && !plain_id(query)) throw Fail("Invalid playlist link");
    const json data = listing(playlist ? "https://www.youtube.com/playlist?list=" + query : "ytsearch25:" + query, 0);
    if (!at(data, "entries").is_array()) throw Fail("yt-dlp returned no results");
    json videos = json::array();
    for (auto &v : at(data, "entries")) {
        const auto id = text(v, "id"), title = text(v, "title");
        if (id.size() != 11 || !at(v, "title").is_string() || title == "[Private video]" || title == "[Deleted video]") continue;
        auto artist = at(v, "channel").is_string() ? text(v, "channel") : at(v, "uploader").is_string() ? text(v, "uploader") : "YouTube";
        videos.push_back({{"id", id}, {"title", title}, {"artist", artist}, {"duration", seconds(at(v, "duration"))}});
    }
    return {{"title", at(data, "title").is_string() ? at(data, "title") : json()}, {"videos", videos}};
}

// ---- streams ---------------------------------------------------------------------
// Stream addresses are tied to this computer's connection and expire after a few hours. They are
// kept in memory and on disk until then, so replays and songs fetched ahead never run yt-dlp
// again. `fresh` passes over both when a player rejects an address.

/// The value of `name=` in an address, as a number. 0 when it has none.
static uint64_t parameter(const std::string &url, const std::string &name) {
    const auto query = url.find('?');
    if (query == url.npos) return 0;
    for (auto &part : split(std::string_view(url).substr(query + 1), '&'))
        if (part.starts_with(name + "=")) return strtoull(part.c_str() + name.size() + 1, nullptr, 10);
    return 0;
}
static bool still_valid(const json &stream) { return parameter(text(stream, "url"), "expire") > (uint64_t)time(nullptr) + 120; }

/// One lookup of the same thing at a time; the others wait and share its result.
static std::shared_ptr<std::mutex> flight(const std::string &key) {
    static std::mutex lock;
    static std::map<std::string, std::shared_ptr<std::mutex>> all;
    std::lock_guard held(lock);
    auto &one = all[key];
    if (!one) one = std::make_shared<std::mutex>();
    return one;
}

/// yt-dlp prints the requested fields first (duration, title, artist) and the address last, once for
/// every format asked for. A second address is the picture's.
json parse_stream(const std::string &printed) {
    std::vector<std::string> fields;
    std::string url, picture;
    for (auto &line : split(printed, '\n')) {
        const auto value = trim(line);
        if (value.starts_with("https://") || value.starts_with("http://")) {
            if (url.empty()) url = value;
            else picture = value;
        } else if (!value.empty() && url.empty()) fields.push_back(value);
    }
    if (url.empty()) throw Fail("yt-dlp returned no media stream");
    auto known = [](const std::string &s) { return s == "NA" ? std::string() : s; };
    std::string title, artist;
    if (fields.size() == 2) title = known(fields[1]);
    else if (fields.size() > 2) {
        for (size_t i = 1; i + 1 < fields.size(); i++) title += (i > 1 ? " " : "") + fields[i];
        artist = known(fields.back());
    }
    const double length = fields.empty() ? 0 : strtod(fields[0].c_str(), nullptr);
    json made{{"url", url}, {"title", title}, {"artist", artist}, {"duration", (uint64_t)std::llround(std::max(0., length))}};
    if (!picture.empty()) made["picture"] = picture;
    return made;
}

// Larger than this the screen of the song never shows it.
static const std::string VIDEO = "bv*[height<=1080][ext=mp4][protocol=https]/bv*[ext=mp4][protocol=https]/bv*[protocol=https]/bv*";
// AAC first: it plays everywhere, and some of YouTube's servers refuse open-ended requests for others.
// The picture is asked for along with it, which takes no longer, so that the video opens quickly.
static const std::string SOUND = "bestaudio[ext=m4a][protocol=https]/bestaudio[ext=m4a]/bestaudio[protocol=https]/bestaudio/best," + VIDEO;

static std::vector<std::string> asking(const std::string &format) {
    std::vector<std::string> args{"--ignore-config", "-f", format, "-g", "--print", "%(duration)s", "--print", "%(title)s", "--print", "%(channel,uploader)s", "--no-warnings"};
    add_cookies(args);
    return args;
}
// Asking for this client first is several times quicker than yt-dlp's own order, which stays
// as the second try in case the name ever stops working.
static std::vector<std::string> asking_fast(const std::string &format) {
    std::vector<std::string> fast{"--extractor-args", "youtube:player_client=visionos;skip=hls,dash"};
    for (auto &a : asking(format)) fast.push_back(a);
    return fast;
}
static std::vector<std::string> asking_with(const std::string &format, const std::string &client, const std::string &visitor) {
    std::string extractor;
    if (!client.empty()) extractor = "player_client=" + client;
    if (!visitor.empty()) extractor += (extractor.empty() ? "" : ";") + std::string("visitor_data=") + visitor;
    auto args = asking(format);
    if (extractor.empty()) return args;
    std::vector<std::string> with{"--extractor-args", "youtube:" + extractor};
    with.insert(with.end(), args.begin(), args.end());
    return with;
}

void youtube_ready() {
    std::lock_guard held(spare_lock);
    const fs::path program = local() / "yt-dlp.exe";
    if (spare.call || !fs::exists(program)) return;
    auto args = asking_fast(SOUND);
    for (const char *more : {"--socket-timeout", "20", "--encoding", "utf-8", "-a", "-"}) args.push_back(more);
    auto errors = std::make_shared<std::string>();
    spare = {start(program, args, errors.get()), errors};
}

static YoutubeAnswer ask_fast(const std::string &format, const std::string &target) {
    if (format == SOUND) {
        Downloader taken;
        { std::lock_guard held(spare_lock); taken = std::move(spare); spare = {}; }
        if (taken.call) {
            youtube_ready();
            try {
                return {true, taken.call(target + "\n"), ""};
            } catch (const Fail &error) {
                const std::string errors = taken.errors && !taken.errors->empty() ? *taken.errors : std::string(error.what());
                return {false, "", errors};
            }
        }
    }
    const fs::path program = install();
    const auto answer = ask(program, asking_fast(format), target);
    if (answer.ok) {
        youtube_ready();
        return {true, answer.output, ""};
    }
    return {false, "", answer.errors.empty() ? std::string("Command failed") : answer.errors};
}

// The visitor id YouTube hands to its own web player; a fresh one is asked for after a bot refusal.
static std::string fresh_visitor() {
    const auto got = fetch({.url = "https://www.youtube.com/youtubei/v1/visitor_id",
                            .method = "POST",
                            .body = R"({"context":{"client":{"clientName":"WEB","clientVersion":"2.20260701.00.00","hl":"en","gl":"US"}}})",
                            .headers = {{"Content-Type", "application/json"},
                                        {"Origin", "https://www.youtube.com"},
                                        {"Referer", "https://www.youtube.com/"},
                                        {"User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"}},
                            .seconds = 8});
    if (got.status != 200) throw Fail("YouTube visitor request failed");
    const json data = json::parse(got.body, nullptr, false);
    const auto &visitor = at(at(data, "responseContext"), "visitorData");
    if (!visitor.is_string() || visitor.get<std::string>().empty()) throw Fail("YouTube visitor request failed");
    return visitor.get<std::string>();
}

static constexpr long long BOT_COOLDOWN = 180;
static std::atomic<long long> bot_until{0};
static std::string bot_message(long long seconds) {
    return "YouTube bot check: try again in " + std::to_string(seconds) + "s (YouTube is refusing this connection)";
}

std::string youtube_try_clients(const std::function<YoutubeAnswer(const YoutubeAttempt &)> &call, const std::function<std::string()> &fresh, long long now, long long &until) {
    if (until > now) throw Fail(bot_message(until - now));
    static const char *clients[] = {"visionos", "android_vr", "tv", ""};
    bool refused = false;
    for (int i = 0; i < 4; i++) {
        YoutubeAttempt attempt;
        attempt.client = clients[i];
        if (refused) {
            try { attempt.visitor = fresh(); } catch (const Fail &) { continue; }
            if (attempt.visitor.empty()) continue;
        }
        const auto answer = call(attempt);
        if (answer.ok) {
            until = 0;
            return answer.output;
        }
        if (youtube_bot_check(answer.error)) {
            refused = true;
            continue;
        }
        if (gone(answer.error)) throw Fail(last_said(answer.error));
        if (i == 0) {
            // An ordinary failure from the quick path still tries yt-dlp's own default order once.
            const auto second = call(YoutubeAttempt{});
            if (second.ok) {
                until = 0;
                return second.output;
            }
            if (youtube_bot_check(second.error)) {
                until = now + BOT_COOLDOWN;
                throw Fail(bot_message(BOT_COOLDOWN));
            }
            throw Fail(last_said(answer.error) + " (fallback: " + last_said(second.error) + ")");
        }
        throw Fail(last_said(answer.error));
    }
    until = now + BOT_COOLDOWN;
    throw Fail(bot_message(BOT_COOLDOWN));
}

bool youtube_has_cookies() { return has_cookies() && auth_cookies(read_file(cookies_file())); }
json youtube_cookie_header() {
    const auto jar = read_file(cookies_file());
    if (!auth_cookies(jar)) throw Fail("Sign in to YouTube Music first.");
    std::string cookie, sapisid;
    for (auto &line : split(jar, '\n')) {
        const auto clean = trim(line);
        if (clean.empty() || clean[0] == '#') continue;
        auto parts = split(clean, '\t');
        if (parts.size() < 7) continue;
        const std::string &domain = parts[0];
        if (domain.find("youtube.com") == std::string::npos) continue;
        const std::string &name = parts[5], &value = parts[6];
        if (name == "SAPISID" || (!sapisid.size() && (name == "__Secure-3PAPISID" || name == "SAPISID1P"))) sapisid = value;
        if (!cookie.empty()) cookie += "; ";
        cookie += name + "=" + value;
    }
    if (cookie.empty() || sapisid.empty()) throw Fail("Your YouTube sign-in has expired. Sign in again.");
    return {{"cookie", cookie}, {"sapisid", sapisid}};
}
void youtube_remember_cookies(const std::string &jar) {
    if (!auth_cookies(jar)) throw Fail("The YouTube session could not be saved.");
    if (!write_file(cookies_file(), jar)) throw Fail("Your YouTube cookies could not be saved.");
    forget_spare();
}
static fs::path login_profile() { return local() / "youtube-login-profile"; }
// One sign-in at a time. Each takes a turn, and ends once a later turn has been given out.
static std::mutex sign_running, sign_lock;
static HANDLE sign_process = nullptr;
static unsigned sign_turn = 0;
static unsigned end_sign_in() {
    std::lock_guard held(sign_lock);
    if (sign_process) TerminateProcess(sign_process, 0);
    return ++sign_turn;
}
void youtube_cancel_sign_in() { end_sign_in(); }
json youtube_sign_in() {
    const unsigned turn = end_sign_in();
    std::lock_guard one(sign_running);
    auto cancelled = [turn] { std::lock_guard held(sign_lock); return turn != sign_turn; };
    std::vector<fs::path> candidates;
    if (const char *pf = getenv("ProgramFiles")) candidates.push_back(fs::path(pf) / "Google/Chrome/Application/chrome.exe");
    if (const char *pf = getenv("ProgramFiles(x86)")) candidates.push_back(fs::path(pf) / "Google/Chrome/Application/chrome.exe");
    if (const char *lad = getenv("LOCALAPPDATA")) candidates.push_back(fs::path(lad) / "Google/Chrome/Application/chrome.exe");
    if (const char *pf = getenv("ProgramFiles(x86)")) candidates.push_back(fs::path(pf) / "Microsoft/Edge/Application/msedge.exe");
    if (const char *pf = getenv("ProgramFiles")) candidates.push_back(fs::path(pf) / "Microsoft/Edge/Application/msedge.exe");
    fs::path browser_exe;
    for (auto &candidate : candidates) {
        std::error_code none;
        if (fs::exists(candidate, none)) { browser_exe = candidate; break; }
    }
    if (browser_exe.empty()) throw Fail("Chrome or Edge is needed to sign in to YouTube Music.");
    const std::string browser = lower(browser_exe.filename().string()).find("msedge") != std::string::npos ? "edge" : "chrome";
    const fs::path profile = login_profile();
    std::error_code none;
    fs::create_directories(profile, none);
    const std::wstring command = L"\"" + browser_exe.wstring() + L"\" --app=\"https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fmusic.youtube.com%2F\" --user-data-dir=\"" + profile.wstring() + L"\" --no-first-run --no-default-browser-check --window-size=560,760 --disable-blink-features=AutomationControlled --remote-debugging-port=0";
    STARTUPINFOW start{sizeof start};
    PROCESS_INFORMATION child{};
    if (!CreateProcessW(browser_exe.c_str(), const_cast<wchar_t *>(command.c_str()), nullptr, nullptr, FALSE, 0, nullptr, nullptr, &start, &child)) throw Fail("The sign-in window could not be opened.");
    CloseHandle(child.hThread);
    { std::lock_guard held(sign_lock); sign_process = child.hProcess; }
    struct Closing {
        HANDLE process;
        ~Closing() {
            std::lock_guard held(sign_lock);
            sign_process = nullptr;
            TerminateProcess(process, 0);
            CloseHandle(process);
        }
    } closing{child.hProcess};
    const fs::path part = local() / "youtube-cookies.part";
    const fs::path program = install();
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::minutes(5);
    std::string result;
    while (!cancelled() && std::chrono::steady_clock::now() < deadline) {
        if (WaitForSingleObject(child.hProcess, 1200) == WAIT_OBJECT_0) {
            // Chrome handed off or was closed; check once before treating it as cancelled.
            std::error_code ignore;
            fs::remove(part, ignore);
            capture(program, {"--ignore-config", "--cookies-from-browser", browser + ":" + narrow(profile / "Default"), "--cookies", narrow(part), "--skip-download", "--flat-playlist", "--playlist-end", "1", "--no-warnings", "--socket-timeout", "10", "--", "https://www.youtube.com/feed/library"});
            const auto jar = read_file(part);
            if (auth_cookies(jar)) result = jar;
            break;
        }
        std::error_code ignore;
        fs::remove(part, ignore);
        capture(program, {"--ignore-config", "--cookies-from-browser", browser + ":" + narrow(profile / "Default"), "--cookies", narrow(part), "--skip-download", "--flat-playlist", "--playlist-end", "1", "--no-warnings", "--socket-timeout", "10", "--", "https://www.youtube.com/feed/library"});
        const auto jar = read_file(part);
        if (auth_cookies(jar)) { result = jar; break; }
    }
    fs::remove(part, none);
    if (cancelled()) throw Fail("YouTube sign-in was cancelled.");
    if (!result.empty()) {
        youtube_remember_cookies(result);
        int count = 0;
        for (auto &line : split(result, '\n')) if (!trim(line).empty() && trim(line)[0] != '#') count++;
        return {{"signed_in", true}, {"browser", browser}, {"cookies", count}};
    }
    const bool exited = WaitForSingleObject(child.hProcess, 0) == WAIT_OBJECT_0;
    throw Fail(exited ? "YouTube sign-in was cancelled." : "YouTube sign-in timed out.");
}
void youtube_forget_cookies() {
    end_sign_in();
    std::lock_guard one(sign_running);
    std::error_code none;
    fs::remove(cookies_file(), none);
    fs::remove(local() / "youtube-cookies.part", none);
    forget_spare();
    // The browser lets go of its files a moment after it is closed.
    for (int i = 0; i < 20; i++) {
        fs::remove_all(login_profile(), none);
        if (!fs::exists(login_profile())) break;
        Sleep(150);
    }
    if (fs::exists(cookies_file()) || fs::exists(login_profile())) throw Fail("Some of your YouTube sign-in could not be removed. Close the sign-in window and sign out again.");
}

/// Only a song that plays ends the wait. One that failed for another reason knows nothing of a wait that
/// began meanwhile, and so leaves it.
void youtube_settle(std::atomic<long long> &wait, bool played, long long now, long long until) {
    if (played) { wait = 0; return; }
    if (until <= now) return;
    for (long long set = wait; set < until && !wait.compare_exchange_weak(set, until);) {}
}

static json resolve(const std::string &id, const std::string &format) {
    const std::string target = "https://www.youtube.com/watch?v=" + id;
    auto call = [&](const YoutubeAttempt &attempt) -> YoutubeAnswer {
        if (attempt.client == "visionos" && attempt.visitor.empty()) return ask_fast(format, target);
        const fs::path program = install();
        const auto got = ask(program, asking_with(format, attempt.client, attempt.visitor), target);
        if (got.ok) return {true, got.output, ""};
        return {false, "", got.errors.empty() ? std::string("Command failed") : got.errors};
    };
    const long long now = (long long)time(nullptr);
    long long until = bot_until.load();
    try {
        const auto said = youtube_try_clients(call, fresh_visitor, now, until);
        youtube_settle(bot_until, true, now, until);
        youtube_ready();
        return parse_stream(said);
    } catch (const Fail &) {
        youtube_settle(bot_until, false, now, until);
        throw;
    }
}

static json stream(const std::string &kind, const std::string &id, const std::string &format, bool fresh) {
    static std::mutex lock;
    static std::map<std::string, json> known;
    const std::string key = kind + ":" + id;
    const fs::path file = local() / "streams.json";
    auto look = [&]() -> json {
        std::lock_guard held(lock);
        auto &found = known[key];
        if (!still_valid(found)) found = at(json::parse(read_file(file), nullptr, false), key.c_str());
        return still_valid(found) ? found : json();
    };
    if (!fresh)
        if (auto found = look(); !found.is_null()) return found;
    const auto gate = flight(key);
    std::lock_guard waiting(*gate);
    if (!fresh)
        if (auto found = look(); !found.is_null()) return found;
    json made = resolve(id, format), picture;
    if (made.contains("picture")) {
        picture = made;
        picture["url"] = made["picture"];
        picture.erase("picture");
        made.erase("picture");
    }
    std::lock_guard held(lock);
    known[key] = made;
    if (!picture.is_null()) known["v:" + id] = picture;
    if (still_valid(made)) {
        const json old = json::parse(read_file(file), nullptr, false);
        json all = json::object();
        if (old.is_object())
            for (auto &[name, value] : old.items()) if (still_valid(value)) all[name] = value;
        all[key] = made;
        if (!picture.is_null()) all["v:" + id] = picture;
        const fs::path part = local() / "streams.json.tmp";
        std::error_code none;
        if (write_file(part, all.dump(-1, ' ', false, json::error_handler_t::replace))) fs::rename(part, file, none);
    }
    return made;
}

json youtube_audio(const std::string &id, bool fresh) {
    if (!video_id(id)) throw Fail("Invalid video id");
    return stream("a", id, SOUND, fresh);
}
json youtube_video(const std::string &id, bool fresh) {
    if (!video_id(id)) throw Fail("Invalid video id");
    return stream("v", id, VIDEO, fresh);
}

// ---- downloaded audio ------------------------------------------------------------
// Kept from one run to the next, so that a song heard before starts at once and YouTube is asked less
// often. Past a gigabyte, about 250 songs, the ones not heard for longest go.
static constexpr uint64_t KEPT = 1ull << 30;

/// Removes what an interrupted download left behind.
void tidy_audio_cache() {
    std::error_code none;
    for (auto &entry : fs::directory_iterator(local() / "audio", none))
        if (entry.path().extension() == ".part") fs::remove(entry.path(), none);
}

/// Some of YouTube's servers refuse an open-ended range but always serve an exact one.
static void download(const std::string &url, const fs::path &target) {
    const uint64_t total = parameter(url, "clen");
    if (!total) throw Fail("Stream URL has no length");
    auto got = fetch({.url = url, .headers = {{"Range", "bytes=0-" + std::to_string(total - 1)}, {"Accept-Encoding", "identity"}}, .seconds = 90});
    if (got.status != 200 && got.status != 206) throw Fail("http status: " + std::to_string(got.status));
    if (got.body.size() != total) throw Fail("Short download: " + std::to_string(got.body.size()) + " of " + std::to_string(total) + " bytes");
    if (!write_file(target, got.body)) throw Fail("The song could not be saved");
}

/// The song's kept copy, if there is one.
fs::path youtube_kept_file(const std::string &id) {
    if (!video_id(id)) return {};
    for (const char *name : {"-a.m4a", "-s.mp3", "-s.m4a"}) {
        const fs::path file = local() / "audio" / (id + name);
        std::error_code none;
        if (const auto size = fs::file_size(file, none); none || size == 0) continue;
        fs::last_write_time(file, fs::file_time_type::clock::now(), none);
        return file;
    }
    return {};
}

/// Removes the songs not heard for longest while there are too many, but never `file`.
static void make_room(const fs::path &file) {
    std::error_code none;
    std::vector<std::pair<fs::file_time_type, fs::path>> all;
    uint64_t total = fs::file_size(file, none);
    for (auto &entry : fs::directory_iterator(file.parent_path(), none))
        if (entry.path().extension() != ".part" && entry.path() != file) all.emplace_back(entry.last_write_time(none), entry.path()), total += entry.file_size(none);
    std::sort(all.begin(), all.end());
    for (size_t i = 0; i < all.size() && total > KEPT; i++) {
        const auto freed = fs::file_size(all[i].second, none);
        if (fs::remove(all[i].second, none)) total -= freed;
    }
}

/// Saves a song from SoundCloud, whose files often come in parts, under the name of the video it stands in for.
fs::path keep_sound(const std::string &id, const std::string &kind, const std::vector<std::string> &parts) {
    if (!plain_id(id) || id.size() > 24 || (kind != "mp3" && kind != "m4a") || parts.empty() || parts.size() > 2000) throw Fail("Invalid song");
    for (auto &url : parts) {
        const auto host = url.starts_with("https://") ? url.substr(8, url.find_first_of("/?#:@\\", 8) - 8) : "";
        if (!host.ends_with(".sndcdn.com") && !host.ends_with(".soundcloud.cloud")) throw Fail("This is not an address of SoundCloud");
    }
    const auto gate = flight("s:" + id);
    std::lock_guard waiting(*gate);
    const fs::path folder = local() / "audio", file = folder / (id + "-s." + kind), part = folder / (id + "-s.part");
    std::error_code none;
    if (const auto size = fs::file_size(file, none); !none && size) return file;
    fs::create_directories(folder);
    std::vector<std::string> got(parts.size());
    const auto shared = connections();
    std::atomic<size_t> next{0};
    std::vector<std::future<void>> workers;
    for (size_t w = 0; w < std::min<size_t>(14, parts.size()); w++)
        workers.push_back(std::async(std::launch::async, [&] {
            for (size_t i; (i = next++) < parts.size();) {
                auto answer = fetch({.url = parts[i], .seconds = 60, .keep = shared});
                if (answer.status != 200) throw Fail("SoundCloud answered " + std::to_string(answer.status));
                got[i] = std::move(answer.body);
            }
        }));
    for (auto &w : workers) w.wait();
    for (auto &w : workers) w.get();
    std::string whole;
    for (auto &piece : got) whole += piece;
    if (whole.empty() || !write_file(part, whole)) throw Fail("The song could not be saved");
    fs::rename(part, file);
    make_room(file);
    return file;
}

/// Downloads the song unless it is already there. One download per song at a time.
fs::path youtube_cached_file(const std::string &id) {
    if (!video_id(id)) throw Fail("Invalid video id");
    const auto gate = flight("f:" + id);
    std::lock_guard waiting(*gate);
    const fs::path folder = local() / "audio";
    fs::create_directories(folder);
    const std::string name = id + "-a";
    const fs::path file = folder / (name + ".m4a"), part = folder / (name + ".part");
    std::error_code none;
    if (const auto size = fs::file_size(file, none); none || size == 0) {
        try {
            download(text(youtube_audio(id, false), "url"), part);
        } catch (const std::exception &first) {
            // The kept address may have expired or been refused.
            try {
                download(text(youtube_audio(id, true), "url"), part);
            } catch (const std::exception &second) {
                throw Fail(std::string(first.what()) + "; fresh: " + second.what());
            }
        }
        fs::rename(part, file);
        make_room(file);
    }
    fs::last_write_time(file, fs::file_time_type::clock::now(), none);
    return file;
}

// ---- albums, artists and playlists -----------------------------------------------

/// The picture of a playlist is its first video's thumbnail.
static std::string cover(const json &entries) {
    const auto id = text(at(entries, size_t(0)), "id");
    return id.size() == 11 ? "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg" : "";
}
static json card(const std::string &id, const std::string &title, const std::string &subtitle, const std::string &image) {
    return {{"id", id}, {"title", title}, {"subtitle", subtitle}, {"image", image}};
}
static std::string last_thumbnail(const json &entry) {
    auto &all = at(entry, "thumbnails");
    return all.is_array() && !all.empty() ? text(all.back(), "url") : "";
}
/// A card for every entry that has a usable id and a title.
template <class Make> static json cards(const json &data, Make make) {
    json out = json::array();
    auto &entries = at(data, "entries");
    if (entries.is_array())
        for (auto &e : entries)
            if (plain_id(text(e, "id")) && at(e, "title").is_string()) out.push_back(make(e));
    return out;
}

/// Album search only returns ids, so each album is opened to learn its name.
static json albums(const std::string &query) {
    const json found = listing("https://music.youtube.com/search?q=" + encode_url(query) + "#albums", 8);
    std::vector<std::string> ids;
    if (at(found, "entries").is_array())
        for (auto &e : at(found, "entries")) if (plain_id(text(e, "id"))) ids.push_back(text(e, "id"));
    json out = json::array();
    // Four at a time: quicker than one by one, without a burst of processes.
    for (size_t from = 0; from < ids.size(); from += 4) {
        std::vector<std::future<json>> jobs;
        for (size_t i = from; i < std::min(from + 4, ids.size()); i++)
            jobs.push_back(std::async(std::launch::async, [id = ids[i]] { return listing("https://music.youtube.com/browse/" + id, 1); }));
        for (auto &job : jobs) {
            json album;
            try { album = job.get(); } catch (const std::exception &) { continue; }
            if (!plain_id(text(album, "id"))) continue;
            auto name = text(album, "title");
            if (name.starts_with("Album - ")) name.erase(0, 8);
            auto &entries = at(album, "entries");
            out.push_back(card(text(album, "id"), name, text(at(entries, size_t(0)), "channel"), cover(entries)));
        }
    }
    return out;
}

json youtube_browse(const std::string &kind, const std::string &query) {
    const std::string results = "https://www.youtube.com/results?search_query=" + encode_url(query) + "&sp=";
    if (kind == "albums") return albums(query);
    if (kind == "playlists")
        return cards(listing(results + "EgIQAw%253D%253D", 20), [](const json &e) { return card(text(e, "id"), text(e, "title"), text(e, "channel"), last_thumbnail(e)); });
    if (kind == "artists") {
        const json found = cards(listing(results + "EgIQAg%253D%253D", 12), [](const json &e) {
            const auto url = last_thumbnail(e);
            return card(text(e, "id"), text(e, "title"), "", url.starts_with("//") ? "https:" + url : url);
        });
        // The auto-made "- Topic" channels have no songs or releases tab of their own.
        json real = json::array();
        for (auto &c : found) if (!text(c, "title").ends_with(" - Topic")) real.push_back(c);
        return real.empty() ? found : real;
    }
    if (!plain_id(query)) throw Fail("Unknown search");
    // One release's picture, fetched after the list is on screen.
    if (kind == "cover") return json::array({card(query, "", "", cover(at(listing("https://www.youtube.com/playlist?list=" + query, 1), "entries")))});
    if (kind != "releases" && kind != "uploads") throw Fail("Unknown search");
    const bool uploads = kind == "uploads";
    try {
        return cards(listing("https://www.youtube.com/channel/" + query + (uploads ? "/videos" : "/releases"), uploads ? 200 : 60), [&](const json &e) {
            return card(text(e, "id"), text(e, "title"), uploads ? std::to_string(seconds(at(e, "duration"))) : text(e, "channel"), "");
        });
    } catch (const Fail &e) {
        if (std::string_view(e.what()).find("does not have a") != std::string_view::npos) return json::array();
        throw;
    }
}
