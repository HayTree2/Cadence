// Reads the songs of a public playlist or album on Spotify, Apple Music or Deezer. Only names are
// read, from the pages anyone can open; the songs themselves are then looked for on YouTube.
#include "engine.h"
#include <algorithm>
#include <regex>
#include <set>

/// The JSON inside the script element that has this id.
static json inside(const std::string &html, const std::string &id) {
    const auto name = html.find("id=\"" + id + "\"");
    const auto from = name == html.npos ? name : html.find('>', name), to = from == html.npos ? from : html.find("</script>", from);
    return to == html.npos ? json() : json::parse(html.begin() + from + 1, html.begin() + to, nullptr, false);
}
static json song(const std::string &title, const std::string &artist, const json &length, double unit, const std::string &cover = "", const std::string &album = "") {
    json made = {{"title", title}, {"artist", artist}, {"duration", length.is_number() ? (uint64_t)(std::max(0., length.get<double>()) / unit) : 0}};
    if (!cover.empty()) made["cover"] = cover;
    if (!album.empty()) made["album"] = album;
    return made;
}

json parse_spotify(const std::string &html) {
    const json page = inside(html, "__NEXT_DATA__");
    const json *entity = &page;
    for (const char *key : {"props", "pageProps", "state", "data", "entity"}) entity = &at(*entity, key);
    json songs = json::array();
    // The page only has the picture of the whole list, which is right for the songs of an album.
    const bool album = text(*entity, "type") == "album";
    const auto cover = album ? text(at(at(at(*entity, "visualIdentity"), "image"), (size_t)0), "url") : "";
    if (auto &list = at(*entity, "trackList"); list.is_array())
        for (auto &t : list) {
            // Artists are set apart by a comma and a space that cannot break.
            auto artist = text(t, "subtitle");
            for (size_t i; (i = artist.find("\xc2\xa0")) != artist.npos;) artist.replace(i, 2, " ");
            if (!text(t, "title").empty()) songs.push_back(song(text(t, "title"), artist, at(t, "duration"), 1000, cover, album ? text(*entity, "name") : ""));
        }
    return {{"title", text(*entity, "name")}, {"songs", songs}};
}

json parse_apple(const std::string &html) {
    json songs = json::array();
    std::set<std::string> seen;
    std::string album;
    // The songs sit at a depth that changes with the page's design, so they are known by their shape.
    std::function<void(const json &)> look = [&](const json &node) {
        if (node.is_object()) {
            auto &about = at(node, "contentDescriptor");
            const auto title = text(node, "title"), id = text(at(about, "identifiers"), "storeAdamID");
            if (text(about, "kind") == "song" && !title.empty() && at(node, "duration").is_number()) {
                auto cover = text(at(at(node, "artwork"), "dictionary"), "url");
                for (auto [from, to] : {std::pair{"{w}", "300"}, {"{h}", "300"}, {"{f}", "jpg"}})
                    if (const auto i = cover.find(from); i != cover.npos) cover.replace(i, 3, to);
                if (seen.insert(id).second) songs.push_back(song(title, text(node, "artistName"), at(node, "duration"), 1000, cover));
                return;
            }
        }
        if (node.is_structured()) for (auto &child : node) look(child);
    };
    look(inside(html, "serialized-server-data"));
    // An album's songs leave the artist out when it is the album's own.
    static const std::regex named("<meta property=\"og:title\" content=\"([^\"]*)\"");
    std::smatch found;
    if (std::regex_search(html, found, named)) album = found[1];
    for (auto [from, to] : {std::pair{"&amp;", "&"}, {"&quot;", "\""}, {"&#39;", "'"}, {"&#x27;", "'"}, {"&lt;", "<"}, {"&gt;", ">"}})
        for (size_t i = 0; (i = album.find(from, i)) != album.npos; i++) album.replace(i, strlen(from), to);
    if (const auto end = album.rfind(" on Apple Music"); end != album.npos) album.erase(end);
    if (const auto by = album.rfind(" by "); by != album.npos) {
        for (auto &s : songs) if (text(s, "artist").empty()) s["artist"] = album.substr(by + 4);
        album.erase(by);
    }
    return {{"title", album}, {"songs", songs}};
}

static json deezer(const std::string &kind, const std::string &id) {
    auto ask = [](const std::string &url) {
        const json got = json::parse(fetch({.url = url, .seconds = 20}).body, nullptr, false);
        if (!got.is_object() || at(got, "error").is_object()) throw Fail("Deezer does not show this list. It may be private.");
        return got;
    };
    const std::string base = "https://api.deezer.com/" + kind + "/" + id;
    const json about = ask(base);
    json songs = json::array();
    for (int from = 0; from < 2000; from += 100) {
        const json part = ask(base + "/tracks?limit=100&index=" + std::to_string(from));
        auto &list = at(part, "data");
        if (!list.is_array() || list.empty()) break;
        for (auto &t : list) {
            auto &album = kind == "album" ? about : at(t, "album");
            songs.push_back(song(text(t, "title"), text(at(t, "artist"), "name"), at(t, "duration"), 1, text(album, "cover_medium"), text(album, "title")));
        }
    }
    return {{"title", text(about, "title")}, {"songs", songs}};
}

/// Where a link leads: the service, "playlist" or "album", its id, and Apple's country. Addresses are
/// put together again from these, so nothing else is ever opened.
std::vector<std::string> list_link(const std::string &link) {
    static const std::regex spotify(R"((?:https?://)?open\.spotify\.com/(?:intl-[a-z-]+/)?(?:embed/)?(playlist|album)/([A-Za-z0-9]{22})(?:[/?#].*)?)"),
        deezer_(R"((?:https?://)?(?:www\.)?deezer\.com/(?:[a-z]{2}(?:-[a-z]{2})?/)?(playlist|album)/([0-9]{1,18})(?:[/?#].*)?)"),
        apple(R"((?:https?://)?music\.apple\.com/([a-z]{2})/(playlist|album)/(?:[^/?#]+/)?((?:pl\.)?[A-Za-z0-9-]{4,60})(?:[/?#].*)?)");
    std::smatch m;
    if (link.size() > 600) return {};
    if (std::regex_match(link, m, spotify)) return {"spotify", m[1], m[2]};
    if (std::regex_match(link, m, deezer_)) return {"deezer", m[1], m[2]};
    if (std::regex_match(link, m, apple)) return {"apple", m[2], m[3], m[1]};
    return {};
}

json import_list(const std::string &link) {
    const auto to = list_link(trim(link));
    if (to.empty()) throw Fail("Paste a playlist or album link from Spotify, Apple Music or Deezer");
    json out;
    if (to[0] == "deezer") out = deezer(to[1], to[2]);
    else {
        const bool spotify = to[0] == "spotify";
        const auto got = fetch({.url = spotify ? "https://open.spotify.com/embed/" + to[1] + "/" + to[2] : "https://music.apple.com/" + to[3] + "/" + to[1] + "/list/" + to[2],
                                .headers = {{"User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}, {"Accept-Language", "en"}}, .seconds = 25});
        if (got.status == 200) out = spotify ? parse_spotify(got.body) : parse_apple(got.body);
    }
    if (at(out, "songs").empty()) throw Fail("No songs were found there. The list may be private or empty.");
    // Spotify's page stops at a hundred songs and does not say how many there are.
    out["cut"] = to[0] == "spotify" && to[1] == "playlist" && out["songs"].size() >= 100;
    if (text(out, "title").empty()) out["title"] = "Imported playlist";
    return out;
}

json find_covers(const std::string &title, const std::string &artist) {
    auto plain = [](std::string s) {
        std::erase(s, '"');
        return s;
    };
    json found = json::array();
    // The exact search misses titles that are written a little differently, the loose one does not.
    for (const auto &query : {"artist:\"" + plain(artist) + "\" track:\"" + plain(title) + "\"", plain(artist + " " + title)}) {
        const json got = json::parse(fetch({.url = "https://api.deezer.com/search?limit=10&q=" + encode_url(query), .seconds = 6}).body, nullptr, false);
        if (auto &list = at(got, "data"); list.is_array())
            for (auto &t : list) {
                json one = song(text(t, "title"), text(at(t, "artist"), "name"), at(t, "duration"), 1);
                one["id"] = text(at(t, "album"), "cover_big");
                one["album"] = text(at(t, "album"), "title");
                if (text(one, "id").starts_with("https://")) found.push_back(one);
            }
        if (!found.empty()) break;
    }
    return found;
}
