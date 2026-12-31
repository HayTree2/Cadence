// The two conversions TagLib needs, in place of the utfcpp library.
#pragma once
#include <cstdint>
#include <exception>
namespace utf8 {
struct exception : std::exception {
    const char *what() const noexcept override { return "Invalid text encoding"; }
};
template <class In, class Out> Out utf8to16(In at, In end, Out out) {
    while (at != end) {
        uint32_t c = static_cast<unsigned char>(*at++);
        int more = c < 0x80 ? 0 : (c >> 5) == 6 ? 1 : (c >> 4) == 14 ? 2 : (c >> 3) == 30 ? 3 : -1;
        if (more < 0) throw exception();
        if (more) c &= 0x3F >> more;
        const uint32_t least[] = {0, 0x80, 0x800, 0x10000};
        for (int i = 0; i < more; i++) {
            if (at == end || (static_cast<unsigned char>(*at) & 0xC0) != 0x80) throw exception();
            c = c << 6 | (static_cast<unsigned char>(*at++) & 0x3F);
        }
        if (c < least[more] || c > 0x10FFFF || (c >= 0xD800 && c < 0xE000)) throw exception();
        if (c >= 0x10000) {
            *out++ = static_cast<wchar_t>(0xD7C0 + (c >> 10));
            *out++ = static_cast<wchar_t>(0xDC00 + (c & 0x3FF));
        } else *out++ = static_cast<wchar_t>(c);
    }
    return out;
}
template <class In, class Out> Out utf16to8(In at, In end, Out out) {
    while (at != end) {
        uint32_t c = static_cast<uint16_t>(*at++);
        if (c >= 0xD800 && c < 0xE000) {
            if (c >= 0xDC00 || at == end || (static_cast<uint16_t>(*at) & 0xFC00) != 0xDC00) throw exception();
            c = 0x10000 + ((c - 0xD800) << 10) + (static_cast<uint16_t>(*at++) - 0xDC00);
        }
        if (c < 0x80) *out++ = static_cast<char>(c);
        else {
            if (c >= 0x10000) { *out++ = static_cast<char>(0xF0 | c >> 18); *out++ = static_cast<char>(0x80 | (c >> 12 & 0x3F)); }
            else if (c >= 0x800) *out++ = static_cast<char>(0xE0 | c >> 12);
            if (c >= 0x800) *out++ = static_cast<char>(0x80 | (c >> 6 & 0x3F));
            else *out++ = static_cast<char>(0xC0 | c >> 6);
            *out++ = static_cast<char>(0x80 | (c & 0x3F));
        }
    }
    return out;
}
}
