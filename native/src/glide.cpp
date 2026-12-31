#include "glide.h"
#include <dwmapi.h>
#include <chrono>
#include <cmath>
#include <optional>
#include <thread>

using Clock = std::chrono::steady_clock;

/// Seconds the window needs to close about two thirds of the gap to the mouse.
static constexpr double LAG = .05;
/// Sent once per screen refresh while the window is moving. Answers 0 when it has settled.
static constexpr UINT STEP = WM_APP + 0x51;

namespace {
struct Spot { double x, y; };
struct Glide {
    /// Where the mouse holds the window, from its top left corner.
    Spot grab, goal, at;
    /// The corner as last placed here. Anything else means Windows moved the window.
    POINT put;
    Clock::time_point then;
    double dpi;
    bool held;
};
}
static std::optional<Glide> now;

double ease(double at, double goal, double seconds) {
    const double next = goal + (at - goal) * std::exp(-seconds / LAG);
    return std::abs(next - goal) < .5 ? goal : next;
}

static RECT corner(HWND window) {
    RECT rect{};
    GetWindowRect(window, &rect);
    return rect;
}
static Spot mouse() {
    POINT point{};
    GetCursorPos(&point);
    return {(double)point.x, (double)point.y};
}
/// Off when Windows is told to skip animations or to drag only an outline.
static bool wanted() {
    for (UINT setting : {SPI_GETCLIENTAREAANIMATION, SPI_GETDRAGFULLWINDOWS}) {
        BOOL on = TRUE;
        SystemParametersInfoW(setting, 0, &on, 0);
        if (!on) return false;
    }
    return true;
}

static bool step(HWND window) {
    if (!now) return false;
    const RECT is = corner(window);
    if (is.left != now->put.x || is.top != now->put.y) {
        // Snapped, maximized or cancelled with Esc: that place wins.
        if (!now->held) {
            now.reset();
            return false;
        }
        now->at = {(double)is.left, (double)is.top};
    }
    if (now->held) {
        const Spot m = mouse();
        now->goal = {m.x - now->grab.x, m.y - now->grab.y};
    }
    const double seconds = std::chrono::duration<double>(Clock::now() - now->then).count();
    now->then = Clock::now();
    now->at = {ease(now->at.x, now->goal.x, seconds), ease(now->at.y, now->goal.y, seconds)};
    now->put = {std::lround(now->at.x), std::lround(now->at.y)};
    const POINT put = now->put;
    const bool done = !now->held && now->at.x == now->goal.x && now->at.y == now->goal.y;
    // Settled before the move, because moving sends messages back here.
    if (done) now.reset();
    if (put.x != is.left || put.y != is.top) SetWindowPos(window, nullptr, put.x, put.y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    return !done;
}

bool glide(HWND window, UINT message, WPARAM w, LPARAM l, LRESULT &result) {
    switch (message) {
        case WM_ENTERSIZEMOVE: now.reset(); break;
        case WM_MOVING: {
            auto &asked = *reinterpret_cast<RECT *>(l);
            const RECT is = corner(window);
            if (asked.right - asked.left != is.right - is.left || asked.bottom - asked.top != is.bottom - is.top) {
                // Leaving a maximized or snapped place: let Windows restore the size first.
                now.reset();
            } else if (now || wanted()) {
                if (!now) {
                    const Spot m = mouse(), goal{(double)asked.left, (double)asked.top};
                    now = Glide{{m.x - goal.x, m.y - goal.y}, goal, {(double)is.left, (double)is.top}, {is.left, is.top}, Clock::now(), (double)GetDpiForWindow(window), true};
                    std::thread([window] {
                        do {
                            if (FAILED(DwmFlush())) Sleep(10);
                        } while (SendMessageW(window, STEP, 0, 0));
                    }).detach();
                }
                asked = is;
                result = TRUE;
                return true;
            }
            break;
        }
        case STEP: result = step(window); return true;
        case WM_DPICHANGED:
            // On a screen with another scale the window changes size, and so does the grip on it.
            if (now) {
                const double dpi = LOWORD(w);
                now->grab = {now->grab.x * dpi / now->dpi, now->grab.y * dpi / now->dpi};
                now->dpi = dpi;
            }
            break;
        case WM_EXITSIZEMOVE: if (now) now->held = false; break;
    }
    return false;
}
