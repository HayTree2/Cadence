// Shows the song on the listener's Discord profile, through Discord's own pipe on this computer.
#include "engine.h"
#include <algorithm>
#include <mutex>

namespace {
struct Pipe {
    HANDLE end = INVALID_HANDLE_VALUE, done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    std::string app;

    void close() {
        if (end != INVALID_HANDLE_VALUE) CloseHandle(end);
        end = INVALID_HANDLE_VALUE;
    }
    /// Reads or writes all of it, or fails: Discord may be hanging or closing.
    void move(bool writing, char *data, DWORD size) {
        while (size) {
            OVERLAPPED wait{};
            wait.hEvent = done;
            ResetEvent(done);
            DWORD count = 0;
            const BOOL now = writing ? WriteFile(end, data, size, nullptr, &wait) : ReadFile(end, data, size, nullptr, &wait);
            bool ok = now || GetLastError() == ERROR_IO_PENDING;
            if (ok && WaitForSingleObject(done, 3000) != WAIT_OBJECT_0) {
                CancelIo(end);
                GetOverlappedResult(end, &wait, &count, TRUE);
                ok = false;
            }
            if (!ok || !GetOverlappedResult(end, &wait, &count, FALSE) || !count) {
                close();
                throw Fail("Discord is not running");
            }
            data += count;
            size -= count;
        }
    }
    /// Sends one message and returns Discord's answer to it.
    json ask(uint32_t kind, const json &message) {
        const std::string body = message.dump(-1, ' ', false, json::error_handler_t::replace);
        uint32_t head[2] = {kind, (uint32_t)body.size()};
        std::string all(reinterpret_cast<char *>(head), sizeof head);
        all += body;
        move(true, all.data(), (DWORD)all.size());
        for (;;) {
            move(false, reinterpret_cast<char *>(head), sizeof head);
            if (head[1] > 1 << 20) {
                close();
                throw Fail("Discord gave no usable answer");
            }
            std::string answer(head[1], 0);
            move(false, answer.data(), head[1]);
            if (head[0] == 3) { // A ping, to be sent back.
                head[0] = 4;
                std::string back(reinterpret_cast<char *>(head), sizeof head);
                back += answer;
                move(true, back.data(), (DWORD)back.size());
                continue;
            }
            const json said = json::parse(answer, nullptr, false);
            if (head[0] == 2) {
                close();
                throw Fail(text(said, "message").empty() ? "Discord closed the connection" : text(said, "message"));
            }
            if (text(said, "evt") == "ERROR") throw Fail(text(at(said, "data"), "message"));
            return said;
        }
    }
    void open(const std::string &id) {
        if (end != INVALID_HANDLE_VALUE && app == id) return;
        close();
        for (int i = 0; i < 10 && end == INVALID_HANDLE_VALUE; i++)
            end = CreateFileW((L"\\\\.\\pipe\\discord-ipc-" + std::to_wstring(i)).c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, nullptr);
        if (end == INVALID_HANDLE_VALUE) throw Fail("Discord is not running");
        ask(0, {{"v", 1}, {"client_id", id}});
        app = id;
    }
};
}

/// `activity` is what the profile shows, or null for nothing.
void discord_show(const std::string &id, const json &activity) {
    static std::mutex lock;
    static auto &pipe = *new Pipe;
    static uint64_t count = 0;
    std::lock_guard held(lock);
    if (id.empty()) return pipe.close();
    if (id.size() > 20 || id.size() < 17 || !std::all_of(id.begin(), id.end(), [](char c) { return c >= '0' && c <= '9'; })) throw Fail("A Discord application ID has 17 to 20 digits");
    const json message{{"cmd", "SET_ACTIVITY"}, {"nonce", std::to_string(++count)}, {"args", {{"pid", GetCurrentProcessId()}, {"activity", activity}}}};
    const bool kept = pipe.end != INVALID_HANDLE_VALUE;
    try {
        pipe.open(id);
        pipe.ask(1, message);
    } catch (const Fail &) {
        // Discord may have been restarted since the last song.
        if (!kept || pipe.end != INVALID_HANDLE_VALUE) throw;
        pipe.open(id);
        pipe.ask(1, message);
    }
}
