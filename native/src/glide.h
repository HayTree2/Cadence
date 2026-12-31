// The window trails the mouse slightly while it is dragged, then settles into place.
//
// Windows still runs the drag itself, so snapping, Esc and dragging a maximized window down all
// work as usual. Only the position it asks for is eased.
#pragma once
#include "common.h"

/// Moves `at` towards `goal`, the same distance over time at any refresh rate.
double ease(double at, double goal, double seconds);
/// Looks at a window message first. True when `result` is the answer to it.
bool glide(HWND window, UINT message, WPARAM w, LPARAM l, LRESULT &result);
