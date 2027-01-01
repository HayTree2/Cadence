// The program: its window, the page inside it, and the calls the page makes.
#include "audio.h"
#include "engine.h"
#include "config.h"
#include "glide.h"
#include <windowsx.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <shlwapi.h>
#include <shobjidl.h>
#include <wrl.h>
#include <algorithm>
#include <chrono>
#include <fstream>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <thread>
#include "webview2/WebView2.h"
#include "webview2/WebView2EnvironmentOptions.h"

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

static constexpr UINT TELL = WM_APP + 1;
static const std::string HOME = "https://tauri.localhost/", FILES = "https://asset.localhost/";

static HWND window, edge;
static ComPtr<ICoreWebView2Environment> environment;
static ComPtr<ICoreWebView2Controller> controller;
static ComPtr<ICoreWebView2> page;

/// Sends a message to the page, from any thread.
static void tell(const std::string &message) {
    auto text = new std::wstring(wide(message));
    if (!PostMessageW(window, TELL, 0, reinterpret_cast<LPARAM>(text))) delete text;
}
static std::string dump(const json &value) { return value.dump(-1, ' ', false, json::error_handler_t::replace); }

// ---- calls from the page ---------------------------------------------------------

/// The picked path, a list of them when several may be picked, or null when cancelled.
static json choose(const json &options, bool saving) {
    ComPtr<IFileDialog> dialog;
    if (FAILED(CoCreateInstance(saving ? CLSID_FileSaveDialog : CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dialog)))) throw Fail("Windows could not open its file window");
    auto yes = [&](const char *key) { return at(options, key).is_boolean() && at(options, key).get<bool>(); };
    const bool several = !saving && yes("multiple");
    FILEOPENDIALOGOPTIONS flags = 0;
    dialog->GetOptions(&flags);
    dialog->SetOptions(flags | FOS_FORCEFILESYSTEM | (yes("directory") ? FOS_PICKFOLDERS : 0) | (several ? FOS_ALLOWMULTISELECT : 0));
    std::vector<std::wstring> words;
    for (auto &f : at(options, "filters")) {
        std::wstring kinds;
        for (auto &e : at(f, "extensions")) kinds += (kinds.empty() ? L"*." : L";*.") + wide(e.get<std::string>());
        words.push_back(wide(text(f, "name")));
        words.push_back(kinds);
    }
    std::vector<COMDLG_FILTERSPEC> filters;
    for (size_t i = 0; i < words.size(); i += 2) filters.push_back({words[i].c_str(), words[i + 1].c_str()});
    if (!filters.empty()) dialog->SetFileTypes((UINT)filters.size(), filters.data());
    if (const auto title = text(options, "title"); !title.empty()) dialog->SetTitle(wide(title).c_str());
    if (const fs::path name = wide(text(options, "defaultPath")); saving && name.has_filename()) {
        dialog->SetFileName(name.filename().c_str());
        // Adds the ending when only a name is typed.
        if (name.has_extension()) dialog->SetDefaultExtension(name.extension().c_str() + 1);
    }
    if (dialog->Show(window) != S_OK) return {};
    auto path = [](IShellItem *item) {
        PWSTR name = nullptr;
        if (FAILED(item->GetDisplayName(SIGDN_FILESYSPATH, &name))) throw Fail("This place is not a folder or file on this computer");
        const auto out = narrow(std::wstring_view(name));
        CoTaskMemFree(name);
        return out;
    };
    ComPtr<IShellItem> item;
    if (!several) return SUCCEEDED(dialog->GetResult(&item)) ? json(path(item.Get())) : json();
    ComPtr<IFileOpenDialog> opened;
    ComPtr<IShellItemArray> items;
    DWORD count = 0;
    json out = json::array();
    if (SUCCEEDED(dialog.As(&opened)) && SUCCEEDED(opened->GetResults(&items))) items->GetCount(&count);
    for (DWORD i = 0; i < count; i++)
        if (SUCCEEDED(items->GetItemAt(i, item.ReleaseAndGetAddressOf()))) out.push_back(path(item.Get()));
    return out;
}

/// Lets what is behind the window show wherever the page paints nothing.
static void see_through(bool on) {
    // Windows mixes a window by its alpha once it has a blur region, even one that covers nothing.
    const HRGN nowhere = CreateRectRgn(0, 0, -1, -1);
    const DWM_BLURBEHIND glass{DWM_BB_ENABLE | DWM_BB_BLURREGION, on, nowhere, FALSE};
    DwmEnableBlurBehindWindow(window, &glass);
    DeleteObject(nowhere);
    // Black is painted without alpha. It has to get under the page too, where the window does not paint otherwise.
    static const auto plain = GetClassLongPtrW(window, GCLP_HBRBACKGROUND);
    const auto style = GetWindowLongPtrW(window, GWL_STYLE);
    SetClassLongPtrW(window, GCLP_HBRBACKGROUND, on ? reinterpret_cast<LONG_PTR>(GetStockObject(BLACK_BRUSH)) : plain);
    SetWindowLongPtrW(window, GWL_STYLE, on ? style & ~WS_CLIPCHILDREN : style | WS_CLIPCHILDREN);
    InvalidateRect(window, nullptr, TRUE);
    if (ComPtr<ICoreWebView2Controller2> c; SUCCEEDED(controller.As(&c))) c->put_DefaultBackgroundColor(on ? COREWEBVIEW2_COLOR{} : COREWEBVIEW2_COLOR{255, 0x0f, 0x0d, 0x0e});
}

static std::string words(const json &args, const char *key) { return args.at(key).get<std::string>(); }
static bool set(const json &args, const char *key) { return at(args, key).is_boolean() && at(args, key).get<bool>(); }

/// One command, answered as JSON text.
static std::string answer(const std::string &cmd, const json &args) {
    if (cmd == "plugin:sql|select") return select(words(args, "query"), args.at("values"));
    if (cmd == "plugin:sql|execute") return dump(execute(words(args, "query"), args.at("values")));
    if (cmd == "plugin:sql|load") {
        open_library();
        return dump(args.at("db"));
    }
    if (cmd == "audio") {
        const auto action = words(args, "action");
        fs::path file;
        // A direct file path (a downloaded YouTube song) instead of a library row.
        if (action == "load") file = at(args, "path").is_string() ? fs::path(wide(words(args, "path"))) : song_path(args.at("id").get<int64_t>());
        // Every one of those goes through the chosen bitrate: from YouTube, from SoundCloud, or kept offline.
        const bool cached = action == "load" && at(args, "path").is_string();
        return dump(play(action, file, at(args, "value").is_number() ? args["value"].get<double>() : 0, at(args, "fade").is_number() ? args["fade"].get<double>() : 0, cached));
    }
    if (cmd == "effects") {
        auto of = [&](const char *key) { return args.at(key).get<float>(); };
        set_effects(of("speed"), of("tape"), of("pitch"), of("reverb"), of("bass"));
        return "null";
    }
    if (cmd == "equalizer") {
        float gains[5];
        for (size_t i = 0; i < 5; i++) gains[i] = args.at("gains").at(i).get<float>();
        set_equalizer(gains);
        return "null";
    }
    if (cmd == "even_loudness") return even_loudness(set(args, "on")), "null";
    if (cmd == "spectrum") return dump(spectrum());
    if (cmd == "cava") return dump(cava(args.at("bars").get<size_t>()));
    if (cmd == "import_list") return dump(import_list(words(args, "link")));
    if (cmd == "net") return dump(net(args));
    if (cmd == "open_url") return open_in_browser(words(args, "url")), "null";
    if (cmd == "find_covers") return dump(find_covers(words(args, "title"), words(args, "artist")));
    if (cmd == "discord") return discord_show(words(args, "id"), at(args, "activity")), "null";
    if (cmd == "bitrate") return dump(bitrate(wide(words(args, "path"))));
    if (cmd == "scan") return dump(scan(args.at("folders").get<std::vector<std::string>>()));
    if (cmd == "youtube") return dump(youtube(words(args, "query"), set(args, "playlist")));
    if (cmd == "youtube_browse") return dump(youtube_browse(words(args, "kind"), words(args, "query")));
    if (cmd == "youtube_audio") return dump(youtube_audio(words(args, "id"), set(args, "fresh")));
    if (cmd == "youtube_video") return dump(youtube_video(words(args, "id"), set(args, "fresh")));
    if (cmd == "youtube_cached_file") return dump(narrow(youtube_cached_file(words(args, "id"))));
    if (cmd == "youtube_cookie_status") return dump(youtube_has_cookies());
    if (cmd == "youtube_cookie_header") return dump(youtube_cookie_header());
    if (cmd == "youtube_sign_in") return dump(youtube_sign_in());
    if (cmd == "youtube_cancel_sign_in") return youtube_cancel_sign_in(), "null";
    if (cmd == "youtube_forget_cookies") return youtube_forget_cookies(), "null";
    if (cmd == "keep_sound") return dump(narrow(keep_sound(words(args, "id"), words(args, "kind"), args.at("parts").get<std::vector<std::string>>())));
    if (cmd == "downloads") return dump(downloads_list());
    if (cmd == "download_track") return download_track(words(args, "media"), words(args, "video")), "null";
    if (cmd == "delete_download") return delete_download(words(args, "media")), "null";
    if (cmd == "download_file") return dump(download_file(words(args, "media")));
    if (cmd == "reset_audio_cache") return youtube_ready(), "null";
    if (cmd == "audio_quality") return audio_quality(args.at("limit").get<int>()), "null";
    if (cmd == "lyrics") {
        const fs::path file = wide(text(args, "path"));
        return dump(lyrics(file, words(args, "artist"), words(args, "track"), words(args, "album"), args.at("duration").get<double>(), set(args, "online")));
    }
    if (cmd == "lastfm_ready") return dump(lastfm_ready());
    if (cmd == "lastfm_start") return dump(lastfm_start());
    if (cmd == "lastfm_finish") return dump(lastfm_finish(words(args, "token")));
    if (cmd == "lastfm_send") return lastfm_send(words(args, "session"), set(args, "now"), args.at("plays")), "null";
    if (cmd == "see_through") return see_through(set(args, "on")), "null";
    if (cmd == "keep_media") return dump(keep_media(roaming() / "media", wide(words(args, "path"))));
    if (cmd == "drop_media") return drop_media(roaming() / "media", wide(words(args, "path"))), "null";
    if (cmd == "save_picture") return save_picture(words(args, "path"), words(args, "data")), "null";
    if (cmd == "plugin:dialog|open") return dump(choose(args.at("options"), false));
    if (cmd == "plugin:dialog|save") return dump(choose(args.at("options"), true));
    if (cmd == "plugin:updater|check") return dump(check_update());
    if (cmd == "plugin:updater|download_and_install") {
        install_update();
        PostMessageW(window, WM_CLOSE, 0, 0);
        return "null";
    }
    if (cmd == "plugin:process|restart") {
        wchar_t self[32768];
        GetModuleFileNameW(nullptr, self, 32768);
        ShellExecuteW(nullptr, L"open", self, nullptr, nullptr, SW_SHOW);
        PostMessageW(window, WM_CLOSE, 0, 0);
        return "null";
    }
    throw Fail("Command " + cmd + " not found");
}

static void serve(const json &call) {
    const auto id = dump(at(call, "id"));
    std::string value;
    try {
        value = ",\"value\":" + answer(call.at("cmd").get<std::string>(), at(call, "args"));
    } catch (const std::exception &error) {
        value = ",\"error\":" + dump(error.what());
    }
    tell("{\"id\":" + id + value + "}");
}

/// Calls that must stay in the order they were made.
class Line {
    std::mutex lock;
    std::condition_variable more;
    std::deque<json> calls;

public:
    Line() {
        std::thread([this] {
            CoInitializeEx(nullptr, COINIT_MULTITHREADED);
            for (;;) {
                std::unique_lock held(lock);
                more.wait(held, [this] { return !calls.empty(); });
                const json call = std::move(calls.front());
                calls.pop_front();
                held.unlock();
                serve(call);
            }
        }).detach();
    }
    void add(json call) {
        std::lock_guard held(lock);
        calls.push_back(std::move(call));
        more.notify_one();
    }
};

static void received(const std::string &message) {
    // Never destroyed, as their threads run until the program ends.
    static auto &sound = *new Line, &data = *new Line;
    json call = json::parse(message, nullptr, false);
    const auto cmd = text(call, "cmd");
    if (cmd.starts_with("plugin:window|")) {
        const auto what = cmd.substr(14);
        const bool full = IsZoomed(window);
        tell("{\"id\":" + dump(at(call, "id")) + ",\"value\":" + (what == "is_maximized" && full ? "true" : what == "is_maximized" ? "false" : "null") + "}");
        if (what == "minimize") ShowWindow(window, SW_MINIMIZE);
        else if (what == "toggle_maximize") ShowWindow(window, full ? SW_RESTORE : SW_MAXIMIZE);
        else if (what == "close") PostMessageW(window, WM_CLOSE, 0, 0);
        else if (what == "start_dragging") {
            POINT at;
            GetCursorPos(&at);
            ReleaseCapture();
            PostMessageW(window, WM_NCLBUTTONDOWN, HTCAPTION, MAKELPARAM(at.x, at.y));
        }
    } else if (cmd.starts_with("plugin:sql|")) data.add(std::move(call));
    else if (cmd == "audio" || cmd == "audio_quality" || cmd == "effects" || cmd == "equalizer" || cmd == "even_loudness") sound.add(std::move(call));
    // The first is asked for many times a second, and answered in microseconds. The second belongs to the window's own thread.
    else if (cmd == "spectrum" || cmd == "cava" || cmd == "see_through") serve(call);
    else
        std::thread([call = std::move(call), dialog = cmd.starts_with("plugin:dialog|")] {
            // Windows' file dialogs need a thread of their own kind.
            CoInitializeEx(nullptr, dialog ? COINIT_APARTMENTTHREADED : COINIT_MULTITHREADED);
            serve(call);
            CoUninitialize();
        }).detach();
}

// ---- files for the page ----------------------------------------------------------

static const wchar_t *kind_of(const std::string &name) {
    static const std::map<std::string, const wchar_t *> kinds{
        {".html", L"text/html"}, {".js", L"text/javascript"}, {".css", L"text/css"}, {".svg", L"image/svg+xml"}, {".woff2", L"font/woff2"},
        {".jpg", L"image/jpeg"}, {".jpeg", L"image/jpeg"}, {".png", L"image/png"}, {".gif", L"image/gif"}, {".webp", L"image/webp"},
        {".jfif", L"image/jpeg"}, {".apng", L"image/apng"}, {".avif", L"image/avif"}, {".bmp", L"image/bmp"}, {".ico", L"image/x-icon"},
        {".mp4", L"video/mp4"}, {".m4v", L"video/mp4"}, {".mov", L"video/quicktime"}, {".webm", L"video/webm"}, {".m4a", L"audio/mp4"}};
    const auto dot = name.rfind('.');
    const auto found = dot == name.npos ? kinds.end() : kinds.find(lower(name.substr(dot)));
    return found == kinds.end() ? L"application/octet-stream" : found->second;
}

static std::string plain_path(std::string url) {
    url.erase(std::min(url.find_first_of("?#"), url.size()));
    std::string out;
    for (size_t i = 0; i < url.size(); i++) {
        if (url[i] == '%' && i + 2 < url.size() && isxdigit((unsigned char)url[i + 1]) && isxdigit((unsigned char)url[i + 2])) {
            out += (char)std::stoi(url.substr(i + 1, 2), nullptr, 16);
            i += 2;
        } else out += url[i];
    }
    return out;
}

struct Reply {
    int status = 404;
    std::wstring headers;
    std::string_view body;
    std::string read;
};

/// A file from disk, or the part of it that was asked for.
static void read_part(Reply &reply, const fs::path &file, std::string range) {
    HANDLE handle = CreateFileW(file.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
    LARGE_INTEGER size{}, from{};
    if (handle == INVALID_HANDLE_VALUE) return;
    GetFileSizeEx(handle, &size);
    int64_t count = size.QuadPart;
    reply.status = 200;
    reply.headers = std::wstring(L"Content-Type: ") + kind_of(narrow(file)) + L"\r\nAccept-Ranges: bytes\r\n";
    if (range.starts_with("bytes=")) {
        char *end;
        const char *start = range.c_str() + 6;
        // "-500" means the last 500 bytes.
        from.QuadPart = *start == '-' ? std::max(0LL, size.QuadPart - _strtoi64(start + 1, &end, 10)) : _strtoi64(start, &end, 10);
        int64_t to = *start != '-' && *end == '-' && end[1] ? _strtoi64(end + 1, nullptr, 10) : size.QuadPart - 1;
        // A long film is handed over in pieces; the player asks for the next one.
        to = std::min({to, size.QuadPart - 1, from.QuadPart + 1024 * 1024 - 1});
        if (from.QuadPart < 0 || from.QuadPart > to) {
            CloseHandle(handle);
            reply.status = 416;
            reply.headers = L"Content-Range: bytes */" + std::to_wstring(size.QuadPart) + L"\r\n";
            return;
        }
        count = to - from.QuadPart + 1;
        reply.status = 206;
        reply.headers += L"Content-Range: bytes " + std::to_wstring(from.QuadPart) + L"-" + std::to_wstring(to) + L"/" + std::to_wstring(size.QuadPart) + L"\r\n";
    }
    DWORD got = 0;
    reply.read.resize((size_t)count);
    if (!SetFilePointerEx(handle, from, nullptr, FILE_BEGIN) || !ReadFile(handle, reply.read.data(), (DWORD)count, &got, nullptr) || got != count) reply = {500};
    CloseHandle(handle);
    reply.body = reply.read;
}

static Reply find(const std::string &url, const std::string &range) {
    Reply reply;
    if (url.starts_with(FILES)) {
        const fs::path file = wide(plain_path(url.substr(FILES.size())));
        const auto folder = lower(narrow(file.parent_path())), name = narrow(file.filename());
        // Only covers and chosen backgrounds, nothing else on the disk.
        if (name.find(':') != name.npos || (folder != lower(narrow(local() / "art")) && folder != lower(narrow(roaming() / "media")))) return {403};
        read_part(reply, file, range);
        // Their names change with their content.
        if (reply.status < 300) reply.headers += L"Cache-Control: max-age=31536000, immutable\r\n";
        reply.headers += L"Access-Control-Allow-Origin: https://tauri.localhost\r\n";
        return reply;
    }
    auto path = plain_path(url.substr(HOME.size()));
    if (path.starts_with("audio/")) {
        const auto name = path.substr(6);
        if (name.find_first_of("/\\:") == name.npos) read_part(reply, local() / "audio" / wide(name), range);
        return reply;
    }
    if (path.empty()) path = "index.html";
    for (auto &asset : ASSETS)
        if (path == asset.path) {
            reply.status = 200;
            reply.body = resource(asset.id);
            reply.headers = std::wstring(L"Content-Type: ") + kind_of(path) + L"\r\n";
            if (path == "index.html") reply.headers += L"Content-Security-Policy: " + wide(CSP) + L"\r\n";
        }
    return reply;
}

/// Narrow on purpose: only YouTube's ad hosts and the addresses its player asks for ads, so
/// ordinary requests pass. Matters only while the video view is open, where the official player runs.
static bool advert(const std::string &address) {
    const auto url = lower(address);
    auto has = [&](const char *part) { return url.find(part) != url.npos; };
    for (auto host : {"doubleclick.net", "2mdn.net", "googlesyndication.com", "googleadservices.com"}) if (has(host)) return true;
    if (!has("youtube.com/") && !has("youtu.be/")) return false;
    for (auto path : {"/pagead/", "get_midroll_info", "/api/stats/ads", "/api/stats/atr", "/ptracking"}) if (has(path)) return true;
    return false;
}

static std::string take(PWSTR text) {
    std::string out = text ? narrow(std::wstring_view(text)) : "";
    CoTaskMemFree(text);
    return out;
}

static HRESULT requested(ICoreWebView2 *, ICoreWebView2WebResourceRequestedEventArgs *args) {
    ComPtr<ICoreWebView2WebResourceRequest> request;
    ComPtr<ICoreWebView2HttpRequestHeaders> headers;
    PWSTR value = nullptr;
    args->get_Request(&request);
    request->get_Uri(&value);
    const auto url = take(value);
    request->get_Headers(&headers);
    auto header = [&](const wchar_t *name) {
        PWSTR text = nullptr;
        return SUCCEEDED(headers->GetHeader(name, &text)) ? take(text) : std::string();
    };
    Reply reply;
    if (url.starts_with(HOME) || url.starts_with(FILES)) {
        try { reply = find(url, header(L"Range")); } catch (const std::exception &) { reply = {500}; }
    } else if (advert(url)) {
        // Some of these come with cookies, which rules out a "*" answer: name the asking page.
        const auto origin = header(L"Origin");
        reply = {200, L"Access-Control-Allow-Origin: " + wide(origin.empty() || origin == "null" ? "*" : origin) + L"\r\nAccess-Control-Allow-Credentials: true\r\n"};
    } else return S_OK;
    ComPtr<IStream> stream;
    if (!reply.body.empty()) stream.Attach(SHCreateMemStream(reinterpret_cast<const BYTE *>(reply.body.data()), (UINT)reply.body.size()));
    ComPtr<ICoreWebView2WebResourceResponse> response;
    environment->CreateWebResourceResponse(stream.Get(), reply.status, reply.status < 300 ? L"OK" : L"Error", reply.headers.c_str(), &response);
    return args->put_Response(response.Get());
}

// ---- the page --------------------------------------------------------------------

static void fit() {
    RECT area;
    GetClientRect(window, &area);
    if (controller) controller->put_Bounds(area);
    // The page covers the top edge, so a thin window above it takes the mouse there for resizing.
    const int thick = GetSystemMetricsForDpi(SM_CYFRAME, GetDpiForWindow(window));
    SetWindowPos(edge, HWND_TOP, 0, 0, IsZoomed(window) ? 0 : area.right, thick, SWP_NOACTIVATE);
    // Windows paints one line of its title bar under the top of the page, seen once the page is see-through. This clears it.
    const MARGINS line{0, 0, !IsZoomed(window), 0};
    DwmExtendFrameIntoClientArea(window, &line);
}

static void start(ICoreWebView2Controller *made) {
    controller = made;
    controller->get_CoreWebView2(&page);
    if (UINT32 process = 0; SUCCEEDED(page->get_BrowserProcessId(&process))) page_sound(process);
    if (ComPtr<ICoreWebView2Controller2> c; SUCCEEDED(controller.As(&c))) c->put_DefaultBackgroundColor({255, 0x0f, 0x0d, 0x0e});
    if (ComPtr<ICoreWebView2Controller4> c; SUCCEEDED(controller.As(&c))) c->put_AllowExternalDrop(FALSE);
    ComPtr<ICoreWebView2Settings> settings;
    page->get_Settings(&settings);
    settings->put_IsStatusBarEnabled(FALSE);
    settings->put_AreDevToolsEnabled(FALSE);
    settings->put_IsZoomControlEnabled(FALSE);
    if (ComPtr<ICoreWebView2Settings5> s; SUCCEEDED(settings.As(&s))) s->put_IsPinchZoomEnabled(FALSE);
    if (ComPtr<ICoreWebView2Settings6> s; SUCCEEDED(settings.As(&s))) s->put_IsSwipeNavigationEnabled(FALSE);

    // The simpler call misses requests made by frames, and YouTube's player is one.
    ComPtr<ICoreWebView2_22> modern;
    page.As(&modern);
    auto watch = [&](const std::wstring &address) {
        if (!modern || FAILED(modern->AddWebResourceRequestedFilterWithRequestSourceKinds(address.c_str(), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL)))
            page->AddWebResourceRequestedFilter(address.c_str(), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
    };
    for (auto address : {L"https://tauri.localhost/*", L"https://asset.localhost/*", L"*doubleclick.net*", L"*2mdn.net*", L"*googlesyndication.com*", L"*googleadservices.com*",
                         L"*youtube.com/pagead/*", L"*youtube.com/get_midroll_info*", L"*youtube.com/api/stats/ads*", L"*youtube.com/api/stats/atr*", L"*youtube.com/ptracking*"})
        watch(address);
    page->add_WebResourceRequested(Callback<ICoreWebView2WebResourceRequestedEventHandler>(requested).Get(), nullptr);
    page->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>([](ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *args) {
        PWSTR value = nullptr;
        args->get_Source(&value);
        if (take(value).starts_with(HOME) && SUCCEEDED(args->TryGetWebMessageAsString(&value))) received(take(value));
        return S_OK;
    }).Get(), nullptr);
    // The names of the fonts on this PC, for the font list.
    page->add_PermissionRequested(Callback<ICoreWebView2PermissionRequestedEventHandler>([](ICoreWebView2 *, ICoreWebView2PermissionRequestedEventArgs *args) {
        COREWEBVIEW2_PERMISSION_KIND kind;
        PWSTR value = nullptr;
        args->get_Uri(&value);
        if (take(value).starts_with(HOME) && SUCCEEDED(args->get_PermissionKind(&kind)) && kind == COREWEBVIEW2_PERMISSION_KIND_LOCAL_FONTS) args->put_State(COREWEBVIEW2_PERMISSION_STATE_ALLOW);
        return S_OK;
    }).Get(), nullptr);
    // The window only ever shows the app itself; anything else belongs in the browser.
    page->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>([](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *args) {
        PWSTR value = nullptr;
        args->get_Uri(&value);
        return take(value).starts_with(HOME) ? S_OK : args->put_Cancel(TRUE);
    }).Get(), nullptr);
    page->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>([](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *args) {
        PWSTR value = nullptr;
        BOOL clicked = FALSE;
        args->put_Handled(TRUE);
        args->get_IsUserInitiated(&clicked);
        if (SUCCEEDED(args->get_Uri(&value)) && clicked) open_in_browser(take(value));
        return S_OK;
    }).Get(), nullptr);
    page->add_WindowCloseRequested(Callback<ICoreWebView2WindowCloseRequestedEventHandler>([](ICoreWebView2 *, IUnknown *) {
        PostMessageW(window, WM_CLOSE, 0, 0);
        return S_OK;
    }).Get(), nullptr);
    page->AddScriptToExecuteOnDocumentCreated(wide(resource(RES_BRIDGE)).c_str(), Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>([](HRESULT, PCWSTR) {
        return page->Navigate(wide(HOME).c_str());
    }).Get());
    fit();
    controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
}

static void no_page() {
    MessageBoxW(window, L"Cadence needs the Microsoft Edge WebView2 Runtime. Install it from Microsoft, then start Cadence again.", L"Cadence", MB_ICONERROR);
    PostQuitMessage(1);
}

static void open_page() {
    auto options = Microsoft::WRL::Make<CoreWebView2EnvironmentOptions>();
    options->put_AdditionalBrowserArguments(wide(BROWSER_ARGS).c_str());
    const HRESULT asked = CreateCoreWebView2EnvironmentWithOptions(nullptr, local().c_str(), options.Get(), Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>([](HRESULT, ICoreWebView2Environment *made) -> HRESULT {
        if (!made) return no_page(), S_OK;
        environment = made;
        return made->CreateCoreWebView2Controller(window, Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>([](HRESULT, ICoreWebView2Controller *view) -> HRESULT {
            view ? start(view) : no_page();
            return S_OK;
        }).Get());
    }).Get());
    if (FAILED(asked)) no_page();
}

// ---- the window ------------------------------------------------------------------

/// How far the page lies inside the window's own rectangle: the sides hold Windows' invisible
/// resize edges.
static RECT insets(UINT dpi) {
    const int side = GetSystemMetricsForDpi(SM_CXFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
    // Any space at the top would show Windows' own title bar as a line.
    return {side, 0, side, side};
}
static SIZE outer(int width, int height, UINT dpi) {
    const RECT in = insets(dpi);
    return {MulDiv(width, dpi, 96) + in.left + in.right, MulDiv(height, dpi, 96) + in.top + in.bottom};
}

static LRESULT CALLBACK handle(HWND hwnd, UINT message, WPARAM w, LPARAM l) {
    LRESULT result = 0;
    if (glide(hwnd, message, w, l, result)) return result;
    switch (message) {
        case TELL: {
            std::unique_ptr<std::wstring> text(reinterpret_cast<std::wstring *>(l));
            if (page) page->PostWebMessageAsJson(text->c_str());
            return 0;
        }
        case WM_NCCALCSIZE: {
            RECT &area = w ? reinterpret_cast<NCCALCSIZE_PARAMS *>(l)->rgrc[0] : *reinterpret_cast<RECT *>(l);
            if (IsZoomed(hwnd)) {
                MONITORINFO screen{sizeof screen};
                if (!GetMonitorInfoW(MonitorFromRect(&area, MONITOR_DEFAULTTONEAREST), &screen)) return 0;
                area = screen.rcWork;
                // One pixel stays free where the taskbar hides itself, or it could not come back.
                auto hidden = [](UINT side) {
                    APPBARDATA bar{sizeof bar};
                    bar.uEdge = side;
                    return SHAppBarMessage(ABM_GETAUTOHIDEBAR, &bar) != 0;
                };
                area.bottom -= hidden(ABE_BOTTOM);
                area.left += hidden(ABE_LEFT);
                area.top += hidden(ABE_TOP);
                area.right -= hidden(ABE_RIGHT);
            } else {
                const RECT in = insets(GetDpiForWindow(hwnd));
                area = {area.left + in.left, area.top + in.top, area.right - in.right, area.bottom - in.bottom};
            }
            return 0;
        }
        case WM_GETMINMAXINFO: {
            const SIZE least = outer(760, 590, GetDpiForWindow(hwnd));
            reinterpret_cast<MINMAXINFO *>(l)->ptMinTrackSize = {least.cx, least.cy};
            return 0;
        }
        case WM_SIZE:
            if (w != SIZE_MINIMIZED) fit();
            // Minimized, the page gives memory back; it takes it again when the window returns.
            if (ComPtr<ICoreWebView2_19> view; page && SUCCEEDED(page.As(&view)))
                view->put_MemoryUsageTargetLevel(w == SIZE_MINIMIZED ? COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW : COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL);
            break;
        case WM_MOVE:
        case WM_MOVING:
            if (controller) controller->NotifyParentWindowPositionChanged();
            break;
        case WM_SETFOCUS:
            if (controller) controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            break;
        case WM_DPICHANGED: {
            const RECT &to = *reinterpret_cast<RECT *>(l);
            SetWindowPos(hwnd, nullptr, to.left, to.top, to.right - to.left, to.bottom - to.top, SWP_NOZORDER | SWP_NOACTIVATE);
            return 0;
        }
        case WM_DESTROY:
            if (controller) controller->Close();
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcW(hwnd, message, w, l);
}

/// The thin strip along the top edge.
static LRESULT CALLBACK handle_edge(HWND hwnd, UINT message, WPARAM w, LPARAM l) {
    if (message == WM_NCHITTEST) return HTTOP;
    if (message == WM_NCLBUTTONDOWN || message == WM_NCLBUTTONDBLCLK) return PostMessageW(GetParent(hwnd), message, HTTOP, l), 0;
    return DefWindowProcW(hwnd, message, w, l);
}

int WINAPI wWinMain(HINSTANCE self, HINSTANCE, PWSTR, int show) {
    if (FAILED(OleInitialize(nullptr))) return 1;
    tidy_audio_cache();
    std::error_code none;
    fs::create_directories(local(), none);
    emit = [](const std::string &event, const json &payload) { tell(dump({{"event", event}, {"payload", payload}})); };

    WNDCLASSEXW kind{sizeof kind};
    kind.lpfnWndProc = handle;
    kind.hInstance = self;
    kind.hIcon = LoadIconW(self, MAKEINTRESOURCEW(1));
    kind.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    kind.hbrBackground = CreateSolidBrush(RGB(0x0f, 0x0d, 0x0e));
    kind.lpszClassName = L"Cadence";
    RegisterClassExW(&kind);
    kind.lpfnWndProc = handle_edge;
    kind.hbrBackground = nullptr;
    kind.lpszClassName = L"CadenceEdge";
    RegisterClassExW(&kind);
    // Windows chooses the place by the size, so that the whole window is on the screen.
    const SIZE first = outer(1300, 866, GetDpiForSystem());
    window = CreateWindowExW(WS_EX_APPWINDOW, L"Cadence", L"Cadence", WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN, CW_USEDEFAULT, CW_USEDEFAULT, first.cx, first.cy, nullptr, nullptr, self, nullptr);
    // Next to invisible, or it would cover the page's first line of pixels. Fully invisible, it would miss the mouse.
    edge = CreateWindowExW(WS_EX_LAYERED, L"CadenceEdge", nullptr, WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS, 0, 0, 0, 0, window, nullptr, self, nullptr);
    SetLayeredWindowAttributes(edge, 0, 1, LWA_ALPHA);
    // The page draws the edge. Windows 10 has no such border and refuses, which is fine.
    const COLORREF color = DWMWA_COLOR_NONE;
    DwmSetWindowAttribute(window, DWMWA_BORDER_COLOR, &color, sizeof color);
    // The screen it landed on may have another scale.
    const SIZE size = outer(1300, 866, GetDpiForWindow(window));
    SetWindowPos(window, nullptr, 0, 0, size.cx, size.cy, SWP_NOMOVE | SWP_NOZORDER | SWP_FRAMECHANGED);
    ShowWindow(window, show);
    // The page asks for its songs as soon as it opens.
    try {
        open_library();
    } catch (const std::exception &error) {
        MessageBoxW(window, (L"The library could not be opened: " + wide(error.what())).c_str(), L"Cadence", MB_ICONERROR);
        return 1;
    }
    open_page();

    MSG message;
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    close_library();
    // Songs, downloads and scans still at work on other threads end here, with the program.
    ExitProcess((UINT)message.wParam);
}
