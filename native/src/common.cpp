#include "common.h"
#include "config.h"
#include <bcrypt.h>
#include <shellapi.h>
#include <shlobj.h>
#include <wincrypt.h>
#include <winhttp.h>
#include <algorithm>
#include <chrono>
#include <fstream>
#include <memory>
#include <thread>

std::function<void(const std::string &, const json &)> emit = [](const std::string &, const json &) {};

std::wstring wide(std::string_view text) {
    std::wstring out(MultiByteToWideChar(CP_UTF8, 0, text.data(), (int)text.size(), nullptr, 0), 0);
    MultiByteToWideChar(CP_UTF8, 0, text.data(), (int)text.size(), out.data(), (int)out.size());
    return out;
}
std::string narrow(std::wstring_view text) {
    std::string out(WideCharToMultiByte(CP_UTF8, 0, text.data(), (int)text.size(), nullptr, 0, nullptr, nullptr), 0);
    WideCharToMultiByte(CP_UTF8, 0, text.data(), (int)text.size(), out.data(), (int)out.size(), nullptr, nullptr);
    return out;
}
std::string trim(std::string_view text) {
    auto from = text.find_first_not_of(" \t\r\n");
    if (from == text.npos) return {};
    return std::string(text.substr(from, text.find_last_not_of(" \t\r\n") - from + 1));
}
std::string lower(std::string text) {
    for (auto &c : text) if (c >= 'A' && c <= 'Z') c += 32;
    return text;
}
std::vector<std::string> split(std::string_view text, char by) {
    std::vector<std::string> out;
    for (size_t from = 0;;) {
        auto to = text.find(by, from);
        out.emplace_back(text.substr(from, to == text.npos ? to : to - from));
        if (to == text.npos) return out;
        from = to + 1;
    }
}
static const json nothing;
const json &at(const json &from, const char *key) {
    if (!from.is_object()) return nothing;
    auto found = from.find(key);
    return found == from.end() ? nothing : *found;
}
const json &at(const json &from, size_t index) {
    return from.is_array() && index < from.size() ? from[index] : nothing;
}
std::string text(const json &value, const char *key) {
    auto &found = at(value, key);
    return found.is_string() ? found.get<std::string>() : std::string();
}

static fs::path known(const KNOWNFOLDERID &id) {
    PWSTR path = nullptr;
    if (FAILED(SHGetKnownFolderPath(id, 0, nullptr, &path))) throw Fail("A Windows folder was not found");
    fs::path out = fs::path(path) / APP_ID;
    CoTaskMemFree(path);
    return out;
}
fs::path roaming() { static fs::path path = known(FOLDERID_RoamingAppData); return path; }
fs::path local() { static fs::path path = known(FOLDERID_LocalAppData); return path; }

std::string read_file(const fs::path &file) {
    std::ifstream in(file, std::ios::binary);
    if (!in) return {};
    return {std::istreambuf_iterator<char>(in), {}};
}
bool write_file(const fs::path &file, std::string_view data) {
    std::ofstream out(file, std::ios::binary);
    out.write(data.data(), (std::streamsize)data.size());
    out.close();
    return !out.fail();
}

// The rules by which programs split their command line again.
static void quote(std::wstring &line, const std::wstring &arg) {
    if (!line.empty()) line += L' ';
    if (!arg.empty() && arg.find_first_of(L" \t\n\v\"") == arg.npos) { line += arg; return; }
    line += L'"';
    size_t slashes = 0;
    for (wchar_t c : arg) {
        if (c == L'\\') { slashes++; continue; }
        line.append(c == L'"' ? slashes * 2 + 1 : slashes, L'\\');
        slashes = 0;
        line += c;
    }
    line.append(slashes * 2, L'\\');
    line += L'"';
}

struct Handle {
    HANDLE h = nullptr;
    ~Handle() { close(); }
    void close() { if (h && h != INVALID_HANDLE_VALUE) CloseHandle(h); h = nullptr; }
};
static std::string drain(HANDLE pipe) {
    std::string out;
    char part[16384];
    DWORD got;
    while (ReadFile(pipe, part, sizeof part, &got, nullptr) && got) out.append(part, got);
    return out;
}

std::function<std::string(const std::string &)> start(const fs::path &program, const std::vector<std::string> &args, std::string *report) {
    std::wstring line;
    quote(line, program.native());
    for (auto &a : args) quote(line, wide(a));
    SECURITY_ATTRIBUTES shared{sizeof shared, nullptr, TRUE};
    struct Ours { Handle out, err, in, process; };
    const auto ours = std::make_shared<Ours>();
    Handle out_write, err_write, in_read;
    if (!CreatePipe(&ours->out.h, &out_write.h, &shared, 0) || !CreatePipe(&ours->err.h, &err_write.h, &shared, 0) || !CreatePipe(&in_read.h, &ours->in.h, &shared, 0))
        throw Fail("Could not start a helper program");
    for (HANDLE mine : {ours->out.h, ours->err.h, ours->in.h}) SetHandleInformation(mine, HANDLE_FLAG_INHERIT, 0);
    // Several can start at once, so each is given only its own pipes.
    HANDLE given[] = {out_write.h, err_write.h, in_read.h};
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
    std::vector<char> memory(size);
    auto list = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(memory.data());
    if (!InitializeProcThreadAttributeList(list, 1, 0, &size)) throw Fail("Could not start a helper program");
    UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, given, sizeof given, nullptr, nullptr);
    STARTUPINFOEXW info{};
    info.StartupInfo.cb = sizeof info;
    info.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    info.StartupInfo.hStdOutput = out_write.h;
    info.StartupInfo.hStdError = err_write.h;
    info.StartupInfo.hStdInput = in_read.h;
    info.lpAttributeList = list;
    PROCESS_INFORMATION made{};
    BOOL ok = CreateProcessW(program.c_str(), line.data(), nullptr, nullptr, TRUE,
                             CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT, nullptr, nullptr, &info.StartupInfo, &made);
    DeleteProcThreadAttributeList(list);
    if (!ok) throw Fail("Could not start " + narrow(program.filename()));
    CloseHandle(made.hThread);
    ours->process.h = made.hProcess;
    return [ours, report](const std::string &input) {
        DWORD wrote = 0;
        if (!input.empty()) WriteFile(ours->in.h, input.data(), (DWORD)input.size(), &wrote, nullptr);
        ours->in.close();
        std::string errors;
        std::thread reader([&] { errors = drain(ours->err.h); });
        std::string output = drain(ours->out.h);
        reader.join();
        WaitForSingleObject(ours->process.h, INFINITE);
        DWORD code = 1;
        GetExitCodeProcess(ours->process.h, &code);
        if (report) *report = errors;
        if (code == 0) return output;
        auto lines = split(trim(errors), '\n');
        std::string last = trim(lines.back());
        throw Fail(last.empty() ? "Command failed" : last);
    };
}
std::string run(const fs::path &program, const std::vector<std::string> &args) { return start(program, args)({}); }
Completed capture(const fs::path &program, const std::vector<std::string> &args) {
    Completed done;
    try {
        done.output = start(program, args, &done.errors)({});
        done.ok = true;
    } catch (const Fail &error) {
        if (done.errors.empty()) done.errors = error.what();
    }
    return done;
}

void open_in_browser(const std::string &url) {
    if (!url.starts_with("https://") && !url.starts_with("http://")) return;
    ShellExecuteW(nullptr, L"open", wide(url).c_str(), nullptr, nullptr, SW_SHOWNORMAL);
}

std::string digest(const wchar_t *kind, std::string_view data) {
    BCRYPT_ALG_HANDLE how = nullptr;
    DWORD size = 0, got = 0;
    std::string out;
    if (BCryptOpenAlgorithmProvider(&how, kind, nullptr, 0) == 0) {
        BCryptGetProperty(how, BCRYPT_HASH_LENGTH, (PUCHAR)&size, sizeof size, &got, 0);
        out.resize(size);
        if (BCryptHash(how, nullptr, 0, (PUCHAR)data.data(), (ULONG)data.size(), (PUCHAR)out.data(), size) != 0) out.clear();
        BCryptCloseAlgorithmProvider(how, 0);
    }
    if (out.empty()) throw Fail("Windows could not compute a checksum");
    return out;
}
std::string hex(std::string_view bytes) {
    std::string out;
    for (unsigned char c : bytes) { out += "0123456789abcdef"[c >> 4]; out += "0123456789abcdef"[c & 15]; }
    return out;
}
std::string encode64(std::string_view bytes) {
    DWORD size = 0;
    const DWORD how = CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF;
    CryptBinaryToStringA((const BYTE *)bytes.data(), (DWORD)bytes.size(), how, nullptr, &size);
    std::string out(size, 0);
    CryptBinaryToStringA((const BYTE *)bytes.data(), (DWORD)bytes.size(), how, out.data(), &size);
    out.resize(size);
    return out;
}
std::string decode64(std::string_view text) {
    DWORD size = 0;
    if (!CryptStringToBinaryA(text.data(), (DWORD)text.size(), CRYPT_STRING_BASE64, nullptr, &size, nullptr, nullptr)) throw Fail("Not base64");
    std::string out(size, 0);
    CryptStringToBinaryA(text.data(), (DWORD)text.size(), CRYPT_STRING_BASE64, (BYTE *)out.data(), &size, nullptr, nullptr);
    out.resize(size);
    return out;
}
std::string encode_url(std::string_view text) {
    std::string out;
    for (unsigned char c : text) {
        if (isalnum(c) || c == '-' || c == '_' || c == '.') out += (char)c;
        else { out += '%'; out += "0123456789ABCDEF"[c >> 4]; out += "0123456789ABCDEF"[c & 15]; }
    }
    return out;
}

struct Net {
    HINTERNET h = nullptr;
    ~Net() { if (h) WinHttpCloseHandle(h); }
};
std::shared_ptr<void> connections() {
    std::wstring proxy;
    if (wchar_t set[256]; DWORD n = GetEnvironmentVariableW(L"HTTPS_PROXY", set, 256)) if (n < 256) proxy = set;
    std::shared_ptr<void> session(WinHttpOpen(L"Cadence", proxy.empty() ? WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY : WINHTTP_ACCESS_TYPE_NAMED_PROXY,
                                              proxy.empty() ? WINHTTP_NO_PROXY_NAME : proxy.c_str(), WINHTTP_NO_PROXY_BYPASS, 0), [](void *h) { if (h) WinHttpCloseHandle(h); });
    return session;
}

Response fetch(const Request &request) {
    using clock = std::chrono::steady_clock;
    const auto until = clock::now() + std::chrono::seconds(request.seconds);
    auto check = [](bool ok) { if (!ok) throw Fail("Could not reach the server"); };
    const std::wstring url = wide(request.url);
    const auto session = request.keep ? request.keep : connections();
    check(!!session);
    const int wait = request.seconds * 1000;
    URL_COMPONENTS parts{sizeof parts};
    parts.dwHostNameLength = parts.dwUrlPathLength = parts.dwExtraInfoLength = (DWORD)-1;
    check(WinHttpCrackUrl(url.c_str(), 0, 0, &parts));
    std::wstring host(parts.lpszHostName, parts.dwHostNameLength), path(parts.lpszUrlPath, parts.dwUrlPathLength + parts.dwExtraInfoLength);
    Net connection{WinHttpConnect(session.get(), host.c_str(), parts.nPort, 0)};
    check(connection.h);
    Net call{WinHttpOpenRequest(connection.h, wide(request.method).c_str(), path.c_str(), nullptr, WINHTTP_NO_REFERER,
                                WINHTTP_DEFAULT_ACCEPT_TYPES, parts.nScheme == INTERNET_SCHEME_HTTPS ? WINHTTP_FLAG_SECURE : 0)};
    check(call.h);
    WinHttpSetTimeouts(call.h, wait, std::min(wait, 20000), wait, wait);
    std::wstring headers;
    for (auto &[name, value] : request.headers) headers += wide(name + ": " + value + "\r\n");
    check(WinHttpSendRequest(call.h, headers.empty() ? WINHTTP_NO_ADDITIONAL_HEADERS : headers.c_str(), (DWORD)headers.size(),
                             (void *)request.body.data(), (DWORD)request.body.size(), (DWORD)request.body.size(), 0));
    check(WinHttpReceiveResponse(call.h, nullptr));
    Response out;
    DWORD number = 0, size = sizeof number;
    WinHttpQueryHeaders(call.h, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, nullptr, &number, &size, nullptr);
    out.status = (int)number;
    size = sizeof out.length;
    WinHttpQueryHeaders(call.h, WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER64, nullptr, &out.length, &size, nullptr);
    std::string part(65536, 0);
    for (DWORD got;;) {
        check(WinHttpReadData(call.h, part.data(), (DWORD)part.size(), &got));
        if (!got) return out;
        if (clock::now() > until) throw Fail("The server took too long to answer");
        if (request.each) request.each({part.data(), got});
        else out.body.append(part, 0, got);
    }
}
