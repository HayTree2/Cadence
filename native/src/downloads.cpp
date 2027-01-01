// Persistent offline YouTube audio, separate from the replaceable playback cache.
#include "engine.h"
#include <algorithm>
#include <ctime>
#include <memory>
#include <mutex>

static fs::path download_folder() { return roaming() / "downloads"; }
static fs::path download_path(const std::string &video) { return download_folder() / (video + ".m4a"); }

static bool present(const fs::path &file) {
    std::error_code error;
    const auto size = fs::file_size(file, error);
    return !error && size > 0;
}

static void validate_media(const std::string &media) {
    if (trim(media).empty() || media.size() > 512) throw Fail("Invalid download media key");
}

static void validate_video(const std::string &video) {
    const bool valid = video.size() == 11 && std::all_of(video.begin(), video.end(), [](unsigned char c) {
        return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_';
    });
    if (!valid) throw Fail("Invalid video id");
}

/// One persistent copy per video at a time; youtube_cached_file has its own cache lock.
static std::shared_ptr<std::mutex> download_flight(const std::string &video) {
    static std::mutex lock;
    static std::map<std::string, std::shared_ptr<std::mutex>> all;
    std::lock_guard held(lock);
    auto &one = all[video];
    if (!one) one = std::make_shared<std::mutex>();
    return one;
}

void download_track(const std::string &media, const std::string &video) {
    validate_media(media);
    validate_video(video);
    const auto gate = download_flight(video);
    std::lock_guard waiting(*gate);
    const fs::path folder = download_folder(), file = download_path(video), part = folder / (video + ".part");
    std::error_code error;
    fs::create_directories(folder, error);
    if (error) throw Fail("The downloads folder could not be created: " + error.message());
    if (!present(file)) {
        const fs::path cached = youtube_cached_file(video);
        fs::remove(part, error);
        error.clear();
        fs::copy_file(cached, part, fs::copy_options::overwrite_existing, error);
        if (error) {
            std::error_code none;
            fs::remove(part, none);
            throw Fail("The offline song could not be copied: " + error.message());
        }
        const auto expected = fs::file_size(cached, error);
        if (error) {
            std::error_code none;
            fs::remove(part, none);
            throw Fail("The cached song size could not be checked: " + error.message());
        }
        const auto actual = fs::file_size(part, error);
        if (error || expected == 0 || actual != expected) {
            std::error_code none;
            fs::remove(part, none);
            throw Fail("Incomplete offline download: " + std::to_string(actual) + " of " + std::to_string(expected) + " bytes");
        }
        fs::remove(file, error);
        if (error) {
            std::error_code none;
            fs::remove(part, none);
            throw Fail("The old offline song could not be replaced: " + error.message());
        }
        fs::rename(part, file, error);
        if (error) {
            std::error_code none;
            fs::remove(part, none);
            throw Fail("The offline song could not be saved: " + error.message());
        }
    }
    execute("INSERT INTO downloads(media,video,added) VALUES(?,?,?) ON CONFLICT(media) DO UPDATE SET video=excluded.video, added=excluded.added",
            json::array({media, video, (int64_t)time(nullptr)}));
}

void delete_download(const std::string &media) {
    validate_media(media);
    const json rows = json::parse(select("SELECT video FROM downloads WHERE media=?", json::array({media})));
    const std::string video = text(at(rows, size_t(0)), "video");
    execute("DELETE FROM downloads WHERE media=?", json::array({media}));
    if (video.empty()) return;
    const json remaining = json::parse(select("SELECT 1 FROM downloads WHERE video=? LIMIT 1", json::array({video})));
    if (remaining.empty()) {
        std::error_code none;
        fs::remove(download_path(video), none);
    }
}

json downloads_list() {
    const json rows = json::parse(select("SELECT media,video FROM downloads ORDER BY added DESC", json::array()));
    json out = json::array();
    for (const auto &row : rows) {
        const auto media = text(row, "media"), video = text(row, "video");
        if (present(download_path(video))) out.push_back({{"media", media}, {"video", video}});
        else execute("DELETE FROM downloads WHERE media=?", json::array({media}));
    }
    return out;
}

/// The file to play without asking YouTube: the offline download, or else the copy kept from an earlier play.
json download_file(const std::string &media) {
    validate_media(media);
    const auto kept = [&] {
        const fs::path file = media.starts_with("youtube:") ? youtube_kept_file(media.substr(8)) : fs::path();
        return file.empty() ? json() : json(narrow(file));
    };
    const json rows = json::parse(select("SELECT video FROM downloads WHERE media=?", json::array({media})));
    const std::string video = text(at(rows, size_t(0)), "video");
    if (video.empty()) return kept();
    const fs::path file = download_path(video);
    if (present(file)) return json(narrow(file));
    execute("DELETE FROM downloads WHERE media=?", json::array({media}));
    return kept();
}
