// Lyrics for the song screen, and Last.fm.
#include "engine.h"
#include "config.h"
#include <algorithm>
#include <cmath>

// ---- lyrics ----------------------------------------------------------------------
// The song's own `.lrc` file or tag first, then LRCLIB, a free database that needs no key. Only
// the title, artist, album and length are sent to it.

static bool blank(const std::string &text) { return trim(text).empty(); }

json find_lyrics(const fs::path &file) {
    const auto beside = read_file(fs::path(file).replace_extension(".lrc"));
    if (!blank(beside) && MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, beside.data(), (int)beside.size(), nullptr, 0)) return beside;
    const auto tagged = fs::exists(file) ? tagged_lyrics(file) : std::string();
    return blank(tagged) ? json() : json(tagged);
}

static json ask(const std::string &path, const std::map<std::string, std::string> &query) {
    std::string url = "https://lrclib.net/api/" + path;
    for (char by = '?'; auto &[name, value] : query) {
        url += by + name + "=" + encode_url(value);
        by = '&';
    }
    const auto got = fetch({.url = url});
    if (got.status == 404) return {};
    if (got.status != 200) throw Fail("LRCLIB answered " + std::to_string(got.status));
    return json::parse(got.body);
}

/// Words typed to get past a filter, such as "b!tch": a sign of a poor entry.
static bool censored(const std::string &words) {
    const std::wstring all = wide(words);
    int masked = 0;
    for (size_t i = 0; i + 2 < all.size(); i++)
        masked += (all[i + 1] == '!' || all[i + 1] == '*') && IsCharAlphaW(all[i]) && IsCharAlphaW(all[i + 2]);
    const auto plain = lower(words);
    for (size_t from = 0; (from = plain.find("fvck", from)) != plain.npos; from += 4) masked++;
    return masked > 2;
}
/// Seconds at which the last timed line comes.
static double ends(const std::string &words) {
    const auto lines = split(words, '\n');
    for (auto line = lines.rbegin(); line != lines.rend(); ++line) {
        const auto close = line->find(']'), colon = line->find(':');
        if (!line->starts_with('[') || close == line->npos || colon > close) continue;
        char *minutes_end, *seconds_end;
        const double minutes = strtod(line->c_str() + 1, &minutes_end), seconds = strtod(line->c_str() + colon + 1, &seconds_end);
        if (minutes_end == line->c_str() + colon && colon > 1 && seconds_end == line->c_str() + close && close > colon + 1) return minutes * 60 + seconds;
    }
    return 0;
}

/// Timed words are used only when their song is about as long as this one; otherwise they drift.
/// Anyone can add to the database, so of those we avoid censored entries and take the one whose
/// timing most others agree with.
std::string pick_lyrics(const std::vector<json> &entries, double length) {
    std::vector<std::string> timed;
    std::vector<double> all;
    for (auto &e : entries) {
        auto &duration = at(e, "duration");
        if (length > 0 && std::abs((duration.is_number() ? duration.get<double>() : 0) - length) > 7) continue;
        if (auto words = text(e, "syncedLyrics"); !blank(words)) {
            all.push_back(ends(words));
            timed.push_back(std::move(words));
        }
    }
    if (timed.empty()) {
        for (auto &e : entries) if (auto words = text(e, "plainLyrics"); !blank(words)) return words;
        return {};
    }
    std::sort(all.begin(), all.end());
    const double usual = all[all.size() / 2];
    auto poor = [&](const std::string &words) { return std::pair(censored(words), (uint64_t)std::abs(ends(words) - usual)); };
    return *std::min_element(timed.begin(), timed.end(), [&](auto &a, auto &b) { return poor(a) < poor(b); });
}

json lyrics(const fs::path &file, const std::string &artist, const std::string &track, const std::string &album, double duration, bool online) {
    if (!file.empty())
        if (auto found = find_lyrics(file); !found.is_null()) return {{"text", found}, {"online", false}};
    if (!online || artist.empty() || track.empty()) return {};
    const json found = ask("search", {{"artist_name", artist}, {"track_name", track}});
    std::vector<json> all;
    if (found.is_array()) all.assign(found.begin(), found.end());
    // The exact match joins the comparison; alone it is not always the best one.
    if (!album.empty() && duration > 0) {
        json exact = ask("get", {{"artist_name", artist}, {"track_name", track}, {"album_name", album}, {"duration", std::to_string(std::llround(duration))}});
        if (!exact.is_null()) all.push_back(std::move(exact));
    }
    const auto words = pick_lyrics(all, duration);
    if (words.empty()) return {};
    // Which entry the words came from, so the app can link to its page.
    json id;
    for (auto &e : all)
        if (text(e, "syncedLyrics") == words || text(e, "plainLyrics") == words) { id = at(e, "id"); break; }
    return {{"text", words}, {"online", true}, {"id", id}};
}

// ---- Last.fm ---------------------------------------------------------------------
// The app's key and secret are compiled in from `lastfm.keys`, which is never committed; a build
// without that file simply has no Last.fm option.

/// Every call is signed: the parameters in name order, then the secret.
std::string lastfm_signature(const std::map<std::string, std::string> &params, const std::string &secret) {
    std::string all;
    for (auto &[name, value] : params) all += name + value;
    return hex(digest(L"MD5", all + secret));
}

/// Errors are "session" (sign in again), "retry" (keep for later) or Last.fm's own message.
static json call(const std::string &method, std::map<std::string, std::string> params) {
    if (!lastfm_ready()) throw Fail("Last.fm is not set up in this build");
    params["method"] = method;
    params["api_key"] = LASTFM_KEY;
    params["api_sig"] = lastfm_signature(params, LASTFM_SECRET);
    params["format"] = "json";
    std::string form;
    for (auto &[name, value] : params) form += (form.empty() ? "" : "&") + encode_url(name) + "=" + encode_url(value);
    json body;
    try {
        body = json::parse(fetch({.url = "https://ws.audioscrobbler.com/2.0/", .method = "POST", .body = form,
                                  .headers = {{"Content-Type", "application/x-www-form-urlencoded"}}, .seconds = 20}).body);
    } catch (const std::exception &) {
        throw Fail("retry");
    }
    auto &error = at(body, "error");
    if (!error.is_number()) return body;
    switch (error.get<int>()) {
        case 9: throw Fail("session");
        // Service offline, temporarily unavailable, or too many requests.
        case 8: case 11: case 16: case 29: throw Fail("retry");
    }
    const auto why = text(body, "message");
    throw Fail(why.empty() ? "Last.fm refused" : why);
}

bool lastfm_ready() { return *LASTFM_KEY && *LASTFM_SECRET; }

/// Opens Last.fm's approval page and returns the token to finish with.
std::string lastfm_start() {
    const auto token = text(call("auth.getToken", {}), "token");
    if (token.empty()) throw Fail("retry");
    open_in_browser(std::string("https://www.last.fm/api/auth/?api_key=") + LASTFM_KEY + "&token=" + token);
    return token;
}
/// Returns the user name and their session key, once they have approved the token.
json lastfm_finish(const std::string &token) {
    const json body = call("auth.getSession", {{"token", token}});
    auto &session = at(body, "session");
    if (!at(session, "name").is_string() || !at(session, "key").is_string()) throw Fail("retry");
    return {text(session, "name"), text(session, "key")};
}
/// `now` shows the song as playing; otherwise up to 50 finished plays are scrobbled.
void lastfm_send(const std::string &session, bool now, const json &plays) {
    std::map<std::string, std::string> params{{"sk", session}};
    for (size_t i = 0; i < std::min<size_t>(plays.size(), 50); i++) {
        auto &p = plays.at(i);
        const std::string at = now ? "" : "[" + std::to_string(i) + "]";
        params["artist" + at] = p.at("artist").get<std::string>();
        params["track" + at] = p.at("track").get<std::string>();
        if (const auto album = p.at("album").get<std::string>(); !album.empty()) params["album" + at] = album;
        if (const auto length = p.at("duration").get<uint64_t>()) params["duration" + at] = std::to_string(length);
        if (!now) params["timestamp" + at] = std::to_string(p.at("timestamp").get<uint64_t>());
    }
    call(now ? "track.updateNowPlaying" : "track.scrobble", params);
}
