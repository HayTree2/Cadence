// What the window calls: the library, YouTube, lyrics, Last.fm and updates.
#pragma once
#include <atomic>
#include "common.h"

/// Opens the library and brings it up to date.
void open_library();
/// Waits for the last change to be written, and allows no more.
void close_library();
/// A file built into the program.
std::string_view resource(int id);
/// The rows as JSON text.
std::string select(const std::string &sql, const json &values);
json execute(const std::string &sql, const json &values);
json scan(const std::vector<std::string> &folders);
fs::path song_path(int64_t id);
json bitrate(const fs::path &file);
std::string tagged_lyrics(const fs::path &file);
std::string keep_media(const fs::path &folder, const fs::path &from);
void drop_media(const fs::path &folder, const fs::path &file);
void save_picture(const std::string &path, const std::string &data);

json youtube(const std::string &query, bool playlist);
json youtube_audio(const std::string &id, bool fresh);
json youtube_video(const std::string &id, bool fresh);
/// Whether yt-dlp's error text is YouTube's sign-in / captcha answer.
bool youtube_bot_check(std::string_view error);
struct YoutubeAttempt { std::string client, visitor; };
struct YoutubeAnswer { bool ok = false; std::string output, error; };
/// Runs YouTube's bounded client list (visionos, android_vr, tv, default). `fresh` supplies a new visitor id
/// after a bot refusal. Throws the cooldown error when every client is refused; `until` is in unix seconds.
std::string youtube_try_clients(const std::function<YoutubeAnswer(const YoutubeAttempt &)> &call, const std::function<std::string()> &fresh, long long now, long long &until);
/// Notes in `wait` what one lookup found out about the cooldown.
void youtube_settle(std::atomic<long long> &wait, bool played, long long now, long long until);
json youtube_browse(const std::string &kind, const std::string &query);
fs::path youtube_cached_file(const std::string &id);
fs::path youtube_kept_file(const std::string &id);
fs::path keep_sound(const std::string &id, const std::string &kind, const std::vector<std::string> &parts);
/// Gets a downloader ready for the next song, so that it need not be started first.
void youtube_ready();
void tidy_audio_cache();
/// Saved YouTube account cookies, used by every yt-dlp request while present.
bool youtube_has_cookies();
json youtube_cookie_header();
json youtube_sign_in();
void youtube_cancel_sign_in();
void youtube_remember_cookies(const std::string &jar);
void youtube_forget_cookies();

void download_track(const std::string &media, const std::string &video);
void delete_download(const std::string &media);
json downloads_list();
json download_file(const std::string &media);

json lyrics(const fs::path &file, const std::string &artist, const std::string &track, const std::string &album, double duration, bool online);

bool lastfm_ready();
std::string lastfm_start();
json lastfm_finish(const std::string &token);
void lastfm_send(const std::string &session, bool now, const json &plays);

/// The names in a public playlist or album on Spotify, Apple Music or Deezer.
json import_list(const std::string &link);
/// One plain web request for the streaming sign-in page: {url, method, headers, body} -> {status, body}.
json net(const json &args);
/// Songs on Deezer with this name, each with the address of its album's cover.
json find_covers(const std::string &title, const std::string &artist);
void discord_show(const std::string &id, const json &activity);

json check_update();
/// Downloads, checks and starts the installer. The app has to close right after.
void install_update();

// Used by the tests as well.
int64_t album_position(unsigned disc, unsigned track, const fs::path &file);
bool supported(const fs::path &file);
std::string thumbnail(std::string_view picture, const fs::path &folder);
std::string pick_lyrics(const std::vector<json> &entries, double length);
json find_lyrics(const fs::path &file);
std::string lastfm_signature(const std::map<std::string, std::string> &params, const std::string &secret);
std::vector<std::string> list_link(const std::string &link);
json parse_spotify(const std::string &html);
json parse_apple(const std::string &html);
json parse_stream(const std::string &printed);
bool signed_by(std::string_view key, std::string_view signature, std::string_view data);
void check_signature(const std::string &data, const std::string &signature, const std::string &version, const std::string &trusted);
bool newer(const std::string &version, const std::string &than);
