// Keyless YouTube search, listings and stream resolution through yt-dlp, which is downloaded once
// and run per request. Nothing here needs a YouTube API key.
#include "engine.h"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <ctime>
#include <future>
#include <memory>
#include <mutex>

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

static std::string retrying(std::vector<std::string> args, const std::string &target) {
    static std::atomic<bool> updated{false};
    const fs::path program = install();
    for (const char *more : {"--socket-timeout", "20", "--encoding", "utf-8", "--"}) args.push_back(more);
    args.push_back(target);
    try {
        return run(program, args);
    } catch (const Fail &error) {
        // YouTube changes break old releases, so update once per session and retry.
        if (updated.exchange(true)) throw;
        try { run(program, {"--ignore-config", "-U"}); } catch (const Fail &) { throw error; }
    }
    return run(program, args);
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

/// yt-dlp prints the requested fields first (duration, title, artist) and the address last.
json parse_stream(const std::string &printed) {
    std::vector<std::string> fields;
    std::string url;
    for (auto &line : split(printed, '\n')) {
        const auto value = trim(line);
        if (value.starts_with("https://") || value.starts_with("http://")) {
            url = value;
            break;
        }
        if (!value.empty()) fields.push_back(value);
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
    return {{"url", url}, {"title", title}, {"artist", artist}, {"duration", (uint64_t)std::llround(std::max(0., length))}};
}

static json resolve(const std::string &id, const std::string &format) {
    const std::vector<std::string> args{"--ignore-config", "-f", format, "-g", "--print", "%(duration)s", "--print", "%(title)s", "--print", "%(channel,uploader)s", "--no-warnings"};
    const std::string target = "https://www.youtube.com/watch?v=" + id;
    // Asking for this client first is several times quicker than yt-dlp's own order, which stays
    // as the second try in case the name ever stops working.
    std::vector<std::string> fast{"--extractor-args", "youtube:player_client=visionos"};
    fast.insert(fast.end(), args.begin(), args.end());
    try {
        return parse_stream(retrying(fast, target));
    } catch (const Fail &error) {
        try {
            return parse_stream(retrying(args, target));
        } catch (const Fail &second) {
            throw Fail(std::string(error.what()) + " (fallback: " + second.what() + ")");
        }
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
    const json made = resolve(id, format);
    std::lock_guard held(lock);
    known[key] = made;
    if (still_valid(made)) {
        const json old = json::parse(read_file(file), nullptr, false);
        json all = json::object();
        if (old.is_object())
            for (auto &[name, value] : old.items()) if (still_valid(value)) all[name] = value;
        all[key] = made;
        const fs::path part = local() / "streams.json.tmp";
        std::error_code none;
        if (write_file(part, all.dump(-1, ' ', false, json::error_handler_t::replace))) fs::rename(part, file, none);
    }
    return made;
}

/// The highest bitrate the listener asked for, in kbps.
static std::atomic<int> quality{364};
void audio_quality(int limit) { quality = std::clamp(limit, 64, 364); }

/// The cache name for the wanted quality, and what to ask for before the usual choice. YouTube has
/// AAC at about 48 and 129 kbps, and 256 for some videos, so there are three real steps.
static std::pair<std::string, std::string> tier() {
    const int limit = quality;
    if (limit < 128) return {"a48", "worstaudio[ext=m4a][protocol=https]/"};
    if (limit < 256) return {"a128", "bestaudio[ext=m4a][protocol=https][abr<=135]/"};
    return {"a", ""};
}
json youtube_audio(const std::string &id, bool fresh) {
    if (!video_id(id)) throw Fail("Invalid video id");
    const auto [kind, first] = tier();
    // AAC first: it plays everywhere, and some of YouTube's servers refuse open-ended requests for others.
    return stream(kind, id, first + "bestaudio[ext=m4a][protocol=https]/bestaudio[ext=m4a]/bestaudio[protocol=https]/bestaudio/best", fresh);
}
json youtube_video(const std::string &id, bool fresh) {
    if (!video_id(id)) throw Fail("Invalid video id");
    return stream("v", id, "bv*[ext=mp4][protocol=https]/bv*[protocol=https]/bv*", fresh);
}

// ---- downloaded audio ------------------------------------------------------------
// Kept for one run of the app: cleared at the start, on closing and when the page reloads, and
// limited in number, so a long session cannot fill the disk.

void clear_audio_cache() {
    std::error_code none;
    fs::remove_all(local() / "audio", none);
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

/// Downloads the song unless it is already there. One download per song at a time.
fs::path youtube_cached_file(const std::string &id) {
    if (!video_id(id)) throw Fail("Invalid video id");
    const auto gate = flight("f:" + id);
    std::lock_guard waiting(*gate);
    const fs::path folder = local() / "audio";
    fs::create_directories(folder);
    // Each quality keeps its own copy, so a change is heard from the next song on.
    const std::string name = id + "-" + tier().first;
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
        // The least recently used songs beyond the limit go.
        std::vector<std::pair<fs::file_time_type, fs::path>> all;
        for (auto &entry : fs::directory_iterator(folder, none))
            if (entry.path().extension() == ".m4a" && entry.path() != file) all.emplace_back(entry.last_write_time(none), entry.path());
        std::sort(all.begin(), all.end());
        for (size_t i = 0; i + 39 < all.size(); i++) fs::remove(all[i].second, none);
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
