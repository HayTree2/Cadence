// The library: its database, reading folders of songs, their covers, and files kept beside it.
#include "engine.h"
#include "config.h"
#include <wincodec.h>
#include <wrl/client.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <fstream>
#include <mutex>
#include <thread>
#include <unordered_map>
#include "sqlite3.h"
#pragma warning(push, 0)
#include "fileref.h"
#include "flac/flacfile.h"
#include "mp4/mp4file.h"
#include "riff/wav/wavfile.h"
#include "tag.h"
#include "toolkit/tpropertymap.h"
#include "toolkit/tvariant.h"
#pragma warning(pop)

using Microsoft::WRL::ComPtr;

// ---- database --------------------------------------------------------------------

static std::recursive_mutex library_lock;
static sqlite3 *library = nullptr;

static void need(bool ok) {
    if (!ok) throw Fail(library ? sqlite3_errmsg(library) : "The library could not be opened");
}

/// One statement, kept ready for its next use.
struct Query {
    std::lock_guard<std::recursive_mutex> held{library_lock};
    sqlite3_stmt *statement = nullptr;
    int bound = 0;

    explicit Query(const std::string &sql) {
        static std::unordered_map<std::string, sqlite3_stmt *> ready;
        if (!library) throw Fail("Library is not loaded");
        auto found = ready.find(sql);
        if (found == ready.end()) {
            if (ready.size() >= 100) {
                for (auto &[_, old] : ready) sqlite3_finalize(old);
                ready.clear();
            }
            need(sqlite3_prepare_v3(library, sql.c_str(), -1, SQLITE_PREPARE_PERSISTENT, &statement, nullptr) == SQLITE_OK);
            found = ready.emplace(sql, statement).first;
        }
        statement = found->second;
    }
    ~Query() {
        sqlite3_reset(statement);
        sqlite3_clear_bindings(statement);
    }
    Query &add(const std::string &text) {
        sqlite3_bind_text(statement, ++bound, text.data(), (int)text.size(), SQLITE_TRANSIENT);
        return *this;
    }
    Query &add(int64_t number) {
        sqlite3_bind_int64(statement, ++bound, number);
        return *this;
    }
    Query &add(const json &value) {
        if (value.is_null()) bound++;
        else if (value.is_string()) add(value.get_ref<const std::string &>());
        else if (value.is_number()) sqlite3_bind_double(statement, ++bound, value.get<double>());
        else add(value.dump());
        return *this;
    }
    bool next() {
        const int got = sqlite3_step(statement);
        need(got == SQLITE_ROW || got == SQLITE_DONE);
        return got == SQLITE_ROW;
    }
    std::string text(int column) {
        auto from = reinterpret_cast<const char *>(sqlite3_column_text(statement, column));
        return from ? std::string(from, sqlite3_column_bytes(statement, column)) : std::string();
    }
};

static void plain(const std::string &sql) { need(sqlite3_exec(library, sql.c_str(), nullptr, nullptr, nullptr) == SQLITE_OK); }

/// All or nothing.
template <class Work> static void together(Work work) {
    std::lock_guard held(library_lock);
    plain("BEGIN");
    try {
        work();
        plain("COMMIT");
    } catch (...) {
        sqlite3_exec(library, "ROLLBACK", nullptr, nullptr, nullptr);
        throw;
    }
}

std::string_view resource(int id) {
    HRSRC found = FindResourceW(nullptr, MAKEINTRESOURCEW(id), RT_RCDATA);
    if (!found) throw Fail("A part of the app is missing");
    return {static_cast<const char *>(LockResource(LoadResource(nullptr, found))), SizeofResource(nullptr, found)};
}

void close_library() { library_lock.lock(); }

void open_library() {
    std::lock_guard held(library_lock);
    if (library) return;
    fs::create_directories(roaming());
    if (sqlite3_open_v2(narrow(roaming() / "cadence.db").c_str(), &library, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nullptr) != SQLITE_OK) {
        const std::string why = library ? sqlite3_errmsg(library) : "The library could not be opened";
        sqlite3_close(library);
        library = nullptr;
        throw Fail(why);
    }
    try {
        sqlite3_busy_timeout(library, 5000);
        plain("PRAGMA journal_mode=WAL");
        plain("PRAGMA foreign_keys=ON");
        // The same record of changes the earlier versions of the app keep, so either can open the library.
        plain("CREATE TABLE IF NOT EXISTS _sqlx_migrations(version BIGINT PRIMARY KEY, description TEXT NOT NULL, installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, success BOOLEAN NOT NULL, checksum BLOB NOT NULL, execution_time BIGINT NOT NULL)");
        const char *names[] = {"Library, settings and playlists", "Track numbers", "Large covers", "Release years"};
        for (int version = 1; version <= 4; version++) {
            if (Query("SELECT 1 FROM _sqlx_migrations WHERE version=?").add((int64_t)version).next()) continue;
            together([&] {
                const std::string sql(resource(RES_SQL + version)), sum = digest(L"SHA384", sql);
                plain(sql);
                Query add("INSERT INTO _sqlx_migrations(version,description,success,checksum,execution_time) VALUES(?,?,TRUE,?,-1)");
                add.add((int64_t)version).add(std::string(names[version - 1]));
                sqlite3_bind_blob(add.statement, 3, sum.data(), (int)sum.size(), SQLITE_TRANSIENT);
                add.next();
            });
        }
        plain("CREATE TABLE IF NOT EXISTS downloads(media TEXT PRIMARY KEY, video TEXT NOT NULL, added INTEGER NOT NULL)");
        plain("CREATE INDEX IF NOT EXISTS download_video ON downloads(video)");
    } catch (...) {
        // Only the message is wanted; the next start tries again.
        sqlite3_close_v2(library);
        library = nullptr;
        throw;
    }
}

/// Text as a JSON string.
static void quote(std::string &out, std::string_view text) {
    out += '"';
    for (const char c : text) {
        if (c == '"' || c == '\\') { out += '\\'; out += c; }
        else if ((unsigned char)c < 0x20) { out += "\\u00"; out += hex({&c, 1}); }
        else out += c;
    }
    out += '"';
}

std::string select(const std::string &sql, const json &values) {
    Query query(sql);
    for (auto &v : values) query.add(v);
    const int columns = sqlite3_column_count(query.statement);
    std::vector<std::string> names;
    for (int i = 0; i < columns; i++) {
        std::string name = i ? "," : "{";
        quote(name, sqlite3_column_name(query.statement, i));
        names.push_back(name + ":");
    }
    // Written out directly: a large library has a hundred thousand values.
    std::string out = "[";
    while (query.next()) {
        if (out.size() > 1) out += ',';
        for (int i = 0; i < columns; i++) {
            out += names[i];
            switch (sqlite3_column_type(query.statement, i)) {
                case SQLITE_INTEGER: out += std::to_string(sqlite3_column_int64(query.statement, i)); break;
                case SQLITE_FLOAT: out += json(sqlite3_column_double(query.statement, i)).dump(); break;
                case SQLITE_TEXT: {
                    auto from = reinterpret_cast<const char *>(sqlite3_column_text(query.statement, i));
                    quote(out, {from, (size_t)sqlite3_column_bytes(query.statement, i)});
                    break;
                }
                default: out += "null";
            }
        }
        out += '}';
    }
    return out += ']';
}

json execute(const std::string &sql, const json &values) {
    Query query(sql);
    for (auto &v : values) query.add(v);
    while (query.next()) {}
    return {sqlite3_changes(library), sqlite3_last_insert_rowid(library)};
}

fs::path song_path(int64_t id) {
    Query query("SELECT locator FROM tracks WHERE id=? AND source='local'");
    if (!query.add(id).next()) throw Fail("This song is no longer in the library");
    return wide(query.text(0));
}

// ---- covers ----------------------------------------------------------------------

/// SipHash 1-3 of the length and the bytes. Covers made by earlier versions carry this name.
static uint64_t cover_name(std::string_view bytes) {
    uint64_t a = 0x736f6d6570736575, b = 0x646f72616e646f6d, c = 0x6c7967656e657261, d = 0x7465646279746573;
    auto round = [&] {
        a += b; b = std::rotl(b, 13); b ^= a; a = std::rotl(a, 32);
        c += d; d = std::rotl(d, 16); d ^= c;
        a += d; d = std::rotl(d, 21); d ^= a;
        c += b; b = std::rotl(b, 17); b ^= c; c = std::rotl(c, 32);
    };
    auto word = [&](uint64_t m) { d ^= m; round(); a ^= m; };
    word(bytes.size());
    size_t at = 0;
    for (; at + 8 <= bytes.size(); at += 8) {
        uint64_t m;
        memcpy(&m, bytes.data() + at, 8);
        word(m);
    }
    uint64_t last = (uint64_t)(bytes.size() + 8) << 56;
    for (size_t i = 0; at + i < bytes.size(); i++) last |= (uint64_t)(unsigned char)bytes[at + i] << (8 * i);
    word(last);
    c ^= 0xff;
    round(); round(); round();
    return a ^ b ^ c ^ d;
}

static bool save_jpeg(IWICImagingFactory *wic, IWICBitmapSource *picture, UINT side, float quality, const fs::path &file) {
    UINT w = 0, h = 0;
    picture->GetSize(&w, &h);
    const double scale = std::min((double)side / w, (double)side / h);
    const UINT width = std::max(1u, (UINT)std::lround(w * scale)), height = std::max(1u, (UINT)std::lround(h * scale));
    ComPtr<IWICBitmapScaler> scaled;
    ComPtr<IWICFormatConverter> colors;
    ComPtr<IWICStream> stream;
    ComPtr<IWICBitmapEncoder> encoder;
    ComPtr<IWICBitmapFrameEncode> frame;
    ComPtr<IPropertyBag2> options;
    PROPBAG2 option{};
    option.pstrName = const_cast<LPOLESTR>(L"ImageQuality");
    VARIANT value{};
    value.vt = VT_R4;
    value.fltVal = quality;
    WICPixelFormatGUID format = GUID_WICPixelFormat24bppBGR;
    return SUCCEEDED(wic->CreateBitmapScaler(&scaled)) && SUCCEEDED(scaled->Initialize(picture, width, height, WICBitmapInterpolationModeFant)) &&
           SUCCEEDED(wic->CreateFormatConverter(&colors)) &&
           SUCCEEDED(colors->Initialize(scaled.Get(), format, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom)) &&
           SUCCEEDED(wic->CreateStream(&stream)) && SUCCEEDED(stream->InitializeFromFilename(file.c_str(), GENERIC_WRITE)) &&
           SUCCEEDED(wic->CreateEncoder(GUID_ContainerFormatJpeg, nullptr, &encoder)) && SUCCEEDED(encoder->Initialize(stream.Get(), WICBitmapEncoderNoCache)) &&
           SUCCEEDED(encoder->CreateNewFrame(&frame, &options)) && SUCCEEDED(options->Write(1, &option, &value)) && SUCCEEDED(frame->Initialize(options.Get())) &&
           SUCCEEDED(frame->SetSize(width, height)) && SUCCEEDED(frame->SetPixelFormat(&format)) && SUCCEEDED(frame->WriteSource(colors.Get(), nullptr)) &&
           SUCCEEDED(frame->Commit()) && SUCCEEDED(encoder->Commit());
}

/// The path of the small cover, or nothing when the picture cannot be used.
std::string thumbnail(std::string_view picture, const fs::path &folder) {
    if (picture.empty() || picture.size() > 16'000'000) return {};
    char name[17];
    snprintf(name, sizeof name, "%llx", (unsigned long long)cover_name(picture));
    // Lists use the small picture; the song screen uses the "-full" one beside it.
    const fs::path little = folder / (std::string(name) + ".jpg"), large = folder / (std::string(name) + "-full.jpg");
    std::error_code none;
    auto made = [&] { return fs::is_regular_file(little, none) && fs::is_regular_file(large, none); };
    if (made()) return narrow(little);
    // The songs of one album share their cover, and may be read at the same time.
    static std::mutex making;
    std::lock_guard one(making);
    if (made()) return narrow(little);
    ComPtr<IWICImagingFactory> wic;
    ComPtr<IWICStream> stream;
    ComPtr<IWICBitmapDecoder> decoder;
    ComPtr<IWICBitmapFrameDecode> frame;
    ComPtr<IWICBitmap> held;
    UINT w = 0, h = 0;
    if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic))) || FAILED(wic->CreateStream(&stream)) ||
        FAILED(stream->InitializeFromMemory((BYTE *)picture.data(), (DWORD)picture.size())) ||
        FAILED(wic->CreateDecoderFromStream(stream.Get(), nullptr, WICDecodeMetadataCacheOnDemand, &decoder)) || FAILED(decoder->GetFrame(0, &frame)) ||
        FAILED(frame->GetSize(&w, &h)) || !w || !h || (uint64_t)w * h > 40'000'000 ||
        FAILED(wic->CreateBitmapFromSource(frame.Get(), WICBitmapCacheOnLoad, &held)))
        return {};
    // Never enlarged: a small cover stays its own size.
    if (save_jpeg(wic.Get(), held.Get(), std::min(std::max(w, h), 960u), .92f, large) && save_jpeg(wic.Get(), held.Get(), 180, .75f, little)) return narrow(little);
    fs::remove(large, none);
    fs::remove(little, none);
    return {};
}

// ---- songs -----------------------------------------------------------------------

/// The position on the album: the file's tags first, else a number leading its name ("03 - Song").
int64_t album_position(unsigned disc, unsigned track, const fs::path &file) {
    if (!track) {
        const std::wstring name = file.stem();
        size_t digits = 0;
        while (digits < name.size() && name[digits] >= '0' && name[digits] <= '9') digits++;
        if (digits < 1 || digits > 3 || digits == name.size() || !wcschr(L" -._)", name[digits])) return 0;
        track = std::stoi(name.substr(0, digits));
    }
    return (int64_t)std::max(disc, 1u) * 1000 + track;
}
bool supported(const fs::path &file) {
    const auto kind = lower(narrow(file.extension()));
    return kind == ".mp3" || kind == ".flac" || kind == ".ogg" || kind == ".wav" || kind == ".m4a";
}

namespace {
struct Track {
    std::string path, title, artist, album, art, stamp;
    int64_t number = 0, year = 0, seconds = 0;
};
struct Entry {
    fs::path path;
    uint64_t size, changed;
};
struct Progress {
    size_t found = 0, skipped = 0, unchanged = 0;
    json told() const { return {{"found", found}, {"skipped", skipped}, {"unchanged", unchanged}}; }
};
}

/// Reaches files deep inside folders, whose whole path is over Windows' usual limit.
static std::wstring deep(const fs::path &path) {
    auto &p = path.native();
    if (p.size() < 240 || p.starts_with(L"\\\\?\\")) return p;
    auto plain = fs::path(path).make_preferred().native();
    return plain.starts_with(L"\\\\") ? L"\\\\?\\UNC" + plain.substr(1) : L"\\\\?\\" + plain;
}

/// Goes by what a file holds, as some songs carry the wrong ending.
static TagLib::FileRef open_tags(const fs::path &path) {
    const std::wstring file = deep(path);
    char start[12] = {};
    if (std::ifstream in(file, std::ios::binary); in) in.read(start, sizeof start);
    const std::string_view all(start, sizeof start), first = all.substr(0, 4);
    if (first == "RIFF" && all.substr(8) == "WAVE") return TagLib::FileRef(new TagLib::RIFF::WAV::File(file.c_str()));
    if (first == "fLaC") return TagLib::FileRef(new TagLib::FLAC::File(file.c_str()));
    if (all.substr(4, 4) == "ftyp") return TagLib::FileRef(new TagLib::MP4::File(file.c_str()));
    return TagLib::FileRef(file.c_str());
}

static bool parse(const Entry &entry, const fs::path &art, Track &out) {
    const auto file = open_tags(entry.path);
    if (file.isNull() || !file.tag() || !file.audioProperties() || !file.audioProperties()->sampleRate()) return false;
    auto told = [](const TagLib::String &s) { return trim(s.to8Bit(true)); };
    auto tag = file.tag();
    unsigned disc = 0;
    if (const auto all = file.file()->properties(); all.contains("DISCNUMBER")) disc = std::max(0, all["DISCNUMBER"].toString().toInt());
    TagLib::ByteVector cover;
    for (const auto &picture : file.complexProperties("PICTURE")) {
        const bool front = picture["pictureType"].toString() == "Front Cover";
        if (cover.isEmpty() || front) cover = picture["data"].toByteVector();
        if (front) break;
    }
    auto or_else = [](std::string text, const char *other) { return text.empty() ? std::string(other) : text; };
    out.path = narrow(entry.path);
    out.title = told(tag->title());
    if (out.title.empty()) out.title = narrow(entry.path.stem());
    out.artist = or_else(told(tag->artist()), "Unknown artist");
    out.album = or_else(told(tag->album()), "Unknown album");
    out.year = tag->year();
    out.number = album_position(disc, tag->track(), entry.path);
    out.seconds = (file.audioProperties()->lengthInMilliseconds() + 500) / 1000;
    out.art = thumbnail({cover.data(), cover.size()}, art);
    return true;
}

static void flush(const std::vector<Track> &rows) {
    together([&] {
        for (auto &t : rows)
            Query("INSERT INTO tracks(source,locator,title,artist,album,duration,art,stamp,number,year) VALUES('local',?,?,?,?,?,?,?,?,?) ON CONFLICT(source,locator) DO UPDATE SET title=excluded.title,artist=excluded.artist,album=excluded.album,duration=excluded.duration,art=excluded.art,stamp=excluded.stamp,number=excluded.number,year=excluded.year")
                .add(t.path).add(t.title).add(t.artist).add(t.album).add(t.seconds).add(t.art).add(t.stamp).add(t.number).add(t.year).next();
    });
}

/// Calls `each` for every file under `folder`, without following links to other places.
template <class Each> static void walk(const fs::path &folder, Progress &stats, Each each) {
    WIN32_FIND_DATAW data;
    HANDLE find = FindFirstFileExW(deep(folder / "*").c_str(), FindExInfoBasic, &data, FindExSearchNameMatch, nullptr, FIND_FIRST_EX_LARGE_FETCH);
    if (find == INVALID_HANDLE_VALUE) {
        stats.skipped++;
        return;
    }
    // Closed before going deeper, so few are open at once.
    std::vector<fs::path> inside;
    std::vector<Entry> files;
    do {
        const std::wstring_view name = data.cFileName;
        if (name == L"." || name == L"..") continue;
        if ((data.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) && IsReparseTagNameSurrogate(data.dwReserved0)) continue;
        if (data.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) inside.push_back(folder / name);
        else if (supported(name))
            files.push_back({folder / name, (uint64_t)data.nFileSizeHigh << 32 | data.nFileSizeLow, (uint64_t)data.ftLastWriteTime.dwHighDateTime << 32 | data.ftLastWriteTime.dwLowDateTime});
    } while (FindNextFileW(find, &data));
    FindClose(find);
    for (auto &file : files) each(file);
    for (auto &path : inside) walk(path, stats, each);
}

json scan(const std::vector<std::string> &folders) {
    const fs::path art = local() / "art";
    fs::create_directories(art);
    std::vector<std::pair<Entry, std::string>> batch;
    Progress stats;
    auto finish = [&] {
        // Four at a time: a virus scanner looks into every file that is opened for the first time.
        std::vector<Track> read(batch.size());
        std::atomic<size_t> next{0};
        std::vector<std::thread> readers;
        for (int i = 0; i < 4; i++)
            readers.emplace_back([&] {
                CoInitializeEx(nullptr, COINIT_MULTITHREADED);
                for (size_t n; (n = next++) < batch.size();) {
                    // One damaged file must not end the scan.
                    try {
                        if (parse(batch[n].first, art, read[n])) read[n].stamp = batch[n].second;
                    } catch (const std::exception &) {}
                }
                CoUninitialize();
            });
        for (auto &reader : readers) reader.join();
        std::erase_if(read, [](const Track &t) { return t.stamp.empty(); });
        stats.found += read.size();
        stats.skipped += batch.size() - read.size();
        batch.clear();
        flush(read);
    };
    auto one = [&](const Entry &file) {
        // The size, and the time of the last change in nanoseconds since 1970.
        const uint64_t since = file.changed > 116444736000000000 ? (file.changed - 116444736000000000) * 100 : 0;
        const std::string stamp = std::to_string(file.size) + ":" + std::to_string(since);
        {
            Query known("SELECT art FROM tracks WHERE source='local' AND locator=? AND stamp=?");
            if (known.add(narrow(file.path)).add(stamp).next()) {
                const std::string cover = known.text(0);
                if (cover.empty() || GetFileAttributesW(wide(cover).c_str()) != INVALID_FILE_ATTRIBUTES) {
                    stats.unchanged++;
                    return;
                }
            }
        }
        batch.emplace_back(file, stamp);
        if (batch.size() >= 64) {
            finish();
            emit("scan-progress", stats.told());
        }
    };
    for (auto &name : folders) {
        const fs::path root = wide(name);
        WIN32_FILE_ATTRIBUTE_DATA about;
        if (!GetFileAttributesExW(deep(root).c_str(), GetFileExInfoStandard, &about)) {
            stats.skipped++;
            continue;
        }
        if (about.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            Query("INSERT OR IGNORE INTO folders VALUES(?)").add(name).next();
            walk(root, stats, one);
        } else if (supported(root)) {
            // A single file (added straight to a playlist) is read but not watched as a folder.
            one({root, (uint64_t)about.nFileSizeHigh << 32 | about.nFileSizeLow, (uint64_t)about.ftLastWriteTime.dwHighDateTime << 32 | about.ftLastWriteTime.dwLowDateTime});
        }
    }
    if (!batch.empty()) finish();
    return stats.told();
}

/// What a song's file really holds, in kbps.
json bitrate(const fs::path &file) {
    const auto song = open_tags(file);
    if (song.isNull() || !song.audioProperties()) throw Fail("This file could not be read");
    const int kbps = song.audioProperties()->bitrate();
    return kbps > 0 ? json(kbps) : json();
}
std::string tagged_lyrics(const fs::path &file) {
    const auto song = open_tags(file);
    if (!song.isNull())
        for (const auto &[key, values] : song.file()->properties())
            // Some files add who the words are from: "LYRICS:someone".
            if (key == "LYRICS" || key.startsWith("LYRICS:")) return values.toString("\n").to8Bit(true);
    return {};
}

// ---- moving backgrounds, banners and pictures ------------------------------------
// A copy of each chosen file is kept with the library, so it stays when the original is moved.
// The page may only read this folder.

/// A picture the page cannot show by itself, as a JPEG that it can.
static bool convert(const fs::path &from, const fs::path &to) {
    ComPtr<IWICImagingFactory> wic;
    ComPtr<IWICBitmapDecoder> decoder;
    ComPtr<IWICBitmapFrameDecode> frame;
    UINT w = 0, h = 0;
    return SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic))) &&
           SUCCEEDED(wic->CreateDecoderFromFilename(from.c_str(), nullptr, GENERIC_READ, WICDecodeMetadataCacheOnDemand, &decoder)) &&
           SUCCEEDED(decoder->GetFrame(0, &frame)) && SUCCEEDED(frame->GetSize(&w, &h)) && w && h &&
           save_jpeg(wic.Get(), frame.Get(), std::min(std::max(w, h), 2560u), .92f, to);
}

std::string keep_media(const fs::path &folder, const fs::path &from) {
    auto kind = lower(narrow(from.extension()));
    const auto among = [&](std::initializer_list<const char *> kinds) { return std::find(kinds.begin(), kinds.end(), kind) != kinds.end(); };
    const bool foreign = among({".tif", ".tiff", ".heic", ".heif", ".jxr", ".wdp", ".dds"});
    if (!foreign && !among({".mp4", ".m4v", ".mov", ".webm", ".gif", ".jpg", ".jpeg", ".jfif", ".png", ".apng", ".webp", ".avif", ".bmp", ".ico", ".svg"}))
        throw Fail("Choose a video or a picture.");
    if (foreign) kind = ".jpg";
    fs::create_directories(folder);
    const auto now = std::chrono::system_clock::now().time_since_epoch();
    const fs::path to = folder / (std::to_string(std::chrono::nanoseconds(now).count()) + kind);
    std::error_code why, none;
    if (foreign) {
        if (convert(from, to)) return narrow(to);
        fs::remove(to, none);
        throw Fail("Windows cannot read this picture. HEIC pictures need Microsoft's HEIF Image Extensions.");
    }
    fs::copy_file(from, to, why);
    if (why) {
        fs::remove(to, none);
        throw Fail(why.message());
    }
    return narrow(to);
}
/// Only ever deletes from its own folder, whatever path it is given.
void drop_media(const fs::path &folder, const fs::path &file) {
    std::error_code none;
    if (file.has_filename() && file.filename() != "..") fs::remove(folder / file.filename(), none);
}
void save_picture(const std::string &path, const std::string &data) {
    const std::string bytes = decode64(data);
    if (!lower(path).ends_with(".png") || !bytes.starts_with("\x89PNG")) throw Fail("Only PNG pictures can be saved");
    if (!write_file(wide(path), bytes)) throw Fail("The picture could not be saved");
}
