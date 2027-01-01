//! The window trails the mouse slightly while it is dragged, then settles into place.
//!
//! Windows still runs the drag itself, so snapping, Esc and dragging a maximized
//! window down all work as usual. Only the position it asks for is eased.
#![cfg(windows)]

use std::{cell::Cell, thread, time::Duration, time::Instant};
use tauri::WebviewWindow;
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Graphics::Dwm::{DwmFlush, DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE},
    UI::{HiDpi::GetDpiForWindow, Shell::*, WindowsAndMessaging::*},
};

/// Seconds the window needs to close about two thirds of the gap to the mouse.
const LAG: f64 = 0.05;
/// Sent once per screen refresh while the window is moving. Answers 0 when it has settled.
const STEP: u32 = WM_APP + 0x51;

#[derive(Clone, Copy)]
struct Glide {
    /// Where the mouse holds the window, from its top left corner.
    grab: (f64, f64),
    goal: (f64, f64),
    at: (f64, f64),
    /// The corner as last placed here. Anything else means Windows moved the window.
    put: (i32, i32),
    then: Instant,
    dpi: f64,
    held: bool,
}

thread_local!(static GLIDE: Cell<Option<Glide>> = const { Cell::new(None) });

/// Moves `at` towards `goal`, the same distance over time at any refresh rate.
fn ease(at: f64, goal: f64, seconds: f64) -> f64 {
    let next = goal + (at - goal) * (-seconds / LAG).exp();
    if (next - goal).abs() < 0.5 {
        goal
    } else {
        next
    }
}

pub fn install(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    unsafe {
        let _ = SetWindowSubclass(hwnd, Some(handle), 1, 0);
        // The page draws the edge. Windows 10 has no such border and refuses, which is fine.
        let none = DWMWA_COLOR_NONE;
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &none as *const _ as _, 4);
    }
}

unsafe fn corner(hwnd: HWND) -> RECT {
    let mut rect = RECT::default();
    let _ = GetWindowRect(hwnd, &mut rect);
    rect
}

unsafe fn mouse() -> (f64, f64) {
    let mut point = POINT::default();
    let _ = GetCursorPos(&mut point);
    (point.x as f64, point.y as f64)
}

/// Off when Windows is told to skip animations or to drag only an outline.
unsafe fn wanted() -> bool {
    [SPI_GETCLIENTAREAANIMATION, SPI_GETDRAGFULLWINDOWS]
        .into_iter()
        .all(|setting| {
            let mut on = 1i32;
            let _ =
                SystemParametersInfoW(setting, 0, Some(&mut on as *mut _ as _), Default::default());
            on != 0
        })
}

unsafe extern "system" fn handle(
    hwnd: HWND,
    message: u32,
    w: WPARAM,
    l: LPARAM,
    _: usize,
    _: usize,
) -> LRESULT {
    match message {
        WM_ENTERSIZEMOVE => GLIDE.set(None),
        WM_MOVING => {
            let asked = &mut *(l.0 as *mut RECT);
            let now = corner(hwnd);
            let resized = asked.right - asked.left != now.right - now.left
                || asked.bottom - asked.top != now.bottom - now.top;
            if resized {
                // Leaving a maximized or snapped place: let Windows restore the size first.
                GLIDE.set(None);
            } else if GLIDE.get().is_some() || wanted() {
                if GLIDE.get().is_none() {
                    let (x, y) = mouse();
                    let goal = (asked.left as f64, asked.top as f64);
                    GLIDE.set(Some(Glide {
                        grab: (x - goal.0, y - goal.1),
                        goal,
                        at: (now.left as f64, now.top as f64),
                        put: (now.left, now.top),
                        then: Instant::now(),
                        dpi: GetDpiForWindow(hwnd) as f64,
                        held: true,
                    }));
                    let window = hwnd.0 as isize;
                    thread::spawn(move || loop {
                        if DwmFlush().is_err() {
                            thread::sleep(Duration::from_millis(10));
                        }
                        if SendMessageW(HWND(window as _), STEP, None, None).0 == 0 {
                            break;
                        }
                    });
                }
                *asked = now;
                return LRESULT(1);
            }
        }
        STEP => return LRESULT(step(hwnd) as isize),
        WM_DPICHANGED => {
            // On a screen with another scale the window changes size, and so does the grip on it.
            if let Some(mut glide) = GLIDE.get() {
                let dpi = (w.0 & 0xffff) as f64;
                glide.grab = (
                    glide.grab.0 * dpi / glide.dpi,
                    glide.grab.1 * dpi / glide.dpi,
                );
                glide.dpi = dpi;
                GLIDE.set(Some(glide));
            }
        }
        WM_EXITSIZEMOVE => {
            if let Some(mut glide) = GLIDE.get() {
                glide.held = false;
                GLIDE.set(Some(glide));
            }
        }
        _ => {}
    }
    DefSubclassProc(hwnd, message, w, l)
}

unsafe fn step(hwnd: HWND) -> bool {
    let Some(mut glide) = GLIDE.get() else {
        return false;
    };
    let now = corner(hwnd);
    if (now.left, now.top) != glide.put {
        // Snapped, maximized or cancelled with Esc: that place wins.
        if !glide.held {
            GLIDE.set(None);
            return false;
        }
        glide.at = (now.left as f64, now.top as f64);
    }
    if glide.held {
        let (x, y) = mouse();
        glide.goal = (x - glide.grab.0, y - glide.grab.1);
    }
    let seconds = glide.then.elapsed().as_secs_f64();
    glide.then = Instant::now();
    glide.at = (
        ease(glide.at.0, glide.goal.0, seconds),
        ease(glide.at.1, glide.goal.1, seconds),
    );
    glide.put = (glide.at.0.round() as i32, glide.at.1.round() as i32);
    let done = !glide.held && glide.at == glide.goal;
    // Saved before the move, because moving sends messages back into `handle`.
    GLIDE.set(if done { None } else { Some(glide) });
    if glide.put != (now.left, now.top) {
        let _ = SetWindowPos(
            hwnd,
            None,
            glide.put.0,
            glide.put.1,
            0,
            0,
            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
        );
    }
    !done
}

#[cfg(test)]
mod tests {
    use super::ease;

    #[test]
    fn trails_then_lands_exactly() {
        let mut at = 0.0;
        for _ in 0..3 {
            let next = ease(at, 300.0, 1.0 / 60.0);
            assert!(next > at && next < 300.0);
            at = next;
        }
        for _ in 0..60 {
            at = ease(at, 300.0, 1.0 / 60.0);
        }
        assert_eq!(at, 300.0);
        // Two short frames cover the same ground as one long one.
        let (one, two) = (
            ease(0.0, 300.0, 0.02),
            ease(ease(0.0, 300.0, 0.01), 300.0, 0.01),
        );
        assert!((one - two).abs() < 1e-6);
    }
}
