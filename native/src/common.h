// Shared by every part of the engine: text, files, processes, hashing and web requests.
#pragma once
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>
#include "json.hpp"

namespace fs = std::filesystem;
using json = nlohmann::json;

/// An error whose text is shown to the listener.
struct Fail : std::runtime_error {
    using std::runtime_error::runtime_error;
};

std::wstring wide(std::string_view text);
std::string narrow(std::wstring_view text);
inline std::string narrow(const fs::path &path) { return narrow(std::wstring_view(path.native())); }
std::string trim(std::string_view text);
std::string lower(std::string text);
std::vector<std::string> split(std::string_view text, char by);
std::string text(const json &value, const char *key);
/// The value, or null when it is missing or `from` is not an object or a list.
const json &at(const json &from, const char *key);
const json &at(const json &from, size_t index);

/// The app's folders, the same ones as before: the library, and what can be made again.
fs::path roaming();
fs::path local();
std::string read_file(const fs::path &file);
bool write_file(const fs::path &file, std::string_view data);

/// Starts a program. Calling what comes back gives it its input, waits for it and returns what it wrote.
/// Dropping that instead ends its input, and with it the program. `errors`, when given, receives its stderr.
std::function<std::string(const std::string &input)> start(const fs::path &program, const std::vector<std::string> &args, std::string *errors = nullptr);
std::string run(const fs::path &program, const std::vector<std::string> &args);
/// A program that ran to the end: what it printed, or everything it wrote on error.
struct Completed { bool ok = false; std::string output, errors; };
Completed capture(const fs::path &program, const std::vector<std::string> &args);
void open_in_browser(const std::string &url);

std::string digest(const wchar_t *kind, std::string_view data);
std::string hex(std::string_view bytes);
std::string encode64(std::string_view bytes);
std::string decode64(std::string_view text);
std::string encode_url(std::string_view text);

struct Request {
    std::string url, method = "GET", body;
    std::map<std::string, std::string> headers;
    int seconds = 15;
    /// Told of every part as it arrives; the answer's body then stays empty.
    std::function<void(std::string_view)> each;
    std::shared_ptr<void> keep;
};
struct Response {
    int status = 0;
    uint64_t length = 0;
    std::string body;
};
/// Requests that share one of these, in `keep`, also share their connections. For many small ones in a row.
std::shared_ptr<void> connections();
Response fetch(const Request &request);

/// Sends an event to the page. Set by the window; without one, nothing listens.
extern std::function<void(const std::string &, const json &)> emit;
