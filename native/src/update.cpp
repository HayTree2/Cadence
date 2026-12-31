// Updates from the public releases, installed only when signed with the updater's key (minisign:
// Ed25519 over a BLAKE2b hash).
#include "engine.h"
#include "config.h"
#include <shellapi.h>
#include <algorithm>
#include <array>
#include <cstring>

static std::string blake2b(std::string_view data) {
    static const uint64_t start[8] = {0x6a09e667f3bcc908, 0xbb67ae8584caa73b, 0x3c6ef372fe94f82b, 0xa54ff53a5f1d36f1,
                                      0x510e527fade682d1, 0x9b05688c2b3e6c1f, 0x1f83d9abfb41bd6b, 0x5be0cd19137e2179};
    static const uint8_t order[10][16] = {
        {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15}, {14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3},
        {11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4}, {7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8},
        {9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13}, {2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9},
        {12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11}, {13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10},
        {6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5}, {10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0}};
    uint64_t h[8];
    std::copy(start, start + 8, h);
    h[0] ^= 0x01010040;
    size_t done = 0;
    do {
        const size_t n = std::min<size_t>(128, data.size() - done);
        uint64_t m[16] = {}, v[16];
        memcpy(m, data.data() + done, n);
        done += n;
        std::copy(h, h + 8, v);
        std::copy(start, start + 8, v + 8);
        v[12] ^= done;
        if (done == data.size()) v[14] = ~v[14];
        for (int r = 0; r < 12; r++) {
            const uint8_t *s = order[r % 10];
            auto mix = [&](int a, int b, int c, int d, int i) {
                v[a] += v[b] + m[s[i]]; v[d] = std::rotr(v[d] ^ v[a], 32); v[c] += v[d]; v[b] = std::rotr(v[b] ^ v[c], 24);
                v[a] += v[b] + m[s[i + 1]]; v[d] = std::rotr(v[d] ^ v[a], 16); v[c] += v[d]; v[b] = std::rotr(v[b] ^ v[c], 63);
            };
            mix(0, 4, 8, 12, 0); mix(1, 5, 9, 13, 2); mix(2, 6, 10, 14, 4); mix(3, 7, 11, 15, 6);
            mix(0, 5, 10, 15, 8); mix(1, 6, 11, 12, 10); mix(2, 7, 8, 13, 12); mix(3, 4, 9, 14, 14);
        }
        for (int i = 0; i < 8; i++) h[i] ^= v[i] ^ v[i + 8];
    } while (done < data.size());
    return {reinterpret_cast<const char *>(h), 64};
}

// Checking an Ed25519 signature, after TweetNaCl (public domain). A number is sixteen pieces of 16 bits.
using Num = std::array<int64_t, 16>;
static const Num ZERO{}, ONE{1};
static const Num D{0x78a3, 0x1359, 0x4dca, 0x75eb, 0xd8ab, 0x4141, 0x0a4d, 0x0070, 0xe898, 0x7779, 0x4079, 0x8cc7, 0xfe73, 0x2b6f, 0x6cee, 0x5203};
static const Num D2{0xf159, 0x26b2, 0x9b94, 0xebd6, 0xb156, 0x8283, 0x149a, 0x00e0, 0xd130, 0xeef3, 0x80f2, 0x198e, 0xfce7, 0x56df, 0xd9dc, 0x2406};
static const Num X{0xd51a, 0x8f25, 0x2d60, 0xc956, 0xa7b2, 0x9525, 0xc760, 0x692c, 0xdc5c, 0xfdd6, 0xe231, 0xc0a4, 0x53fe, 0xcd6e, 0x36d3, 0x2169};
static const Num Y{0x6658, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666};
static const Num I{0xa0b0, 0x4a0e, 0x1b27, 0xc4ee, 0xe478, 0xad2f, 0x1806, 0x2f43, 0xd7a7, 0x3dfb, 0x0099, 0x2b4d, 0xdf0b, 0x4fc1, 0x2480, 0x2b83};

static void carry(Num &o) {
    for (int i = 0; i < 16; i++) {
        o[i] += 1LL << 16;
        const int64_t c = o[i] >> 16;
        o[(i + 1) * (i < 15)] += c - 1 + 37 * (c - 1) * (i == 15);
        o[i] -= c * 65536;
    }
}
static Num operator+(const Num &a, const Num &b) { Num o; for (int i = 0; i < 16; i++) o[i] = a[i] + b[i]; return o; }
static Num operator-(const Num &a, const Num &b) { Num o; for (int i = 0; i < 16; i++) o[i] = a[i] - b[i]; return o; }
static Num operator*(const Num &a, const Num &b) {
    int64_t t[31] = {};
    for (int i = 0; i < 16; i++) for (int j = 0; j < 16; j++) t[i + j] += a[i] * b[j];
    for (int i = 0; i < 15; i++) t[i] += 38 * t[i + 16];
    Num o;
    std::copy(t, t + 16, o.begin());
    carry(o);
    carry(o);
    return o;
}
static std::array<uint8_t, 32> pack(Num t) {
    carry(t);
    carry(t);
    carry(t);
    for (int j = 0; j < 2; j++) {
        Num m;
        m[0] = t[0] - 0xffed;
        for (int i = 1; i < 15; i++) {
            m[i] = t[i] - 0xffff - ((m[i - 1] >> 16) & 1);
            m[i - 1] &= 0xffff;
        }
        m[15] = t[15] - 0x7fff - ((m[14] >> 16) & 1);
        const bool below = (m[15] >> 16) & 1;
        m[14] &= 0xffff;
        if (!below) t = m;
    }
    std::array<uint8_t, 32> o;
    for (int i = 0; i < 16; i++) {
        o[2 * i] = (uint8_t)t[i];
        o[2 * i + 1] = (uint8_t)(t[i] >> 8);
    }
    return o;
}

using Point = std::array<Num, 4>;
static Point sum(const Point &p, const Point &q) {
    const Num a = (p[1] - p[0]) * (q[1] - q[0]), b = (p[0] + p[1]) * (q[0] + q[1]), c = p[3] * q[3] * D2;
    Num d = p[2] * q[2];
    d = d + d;
    const Num e = b - a, f = d - c, g = d + c, h = b + a;
    return {e * f, h * g, g * f, e * h};
}
/// Signatures are public, so this need not hide how long it takes.
static Point times(Point q, const uint8_t (&s)[32]) {
    Point p{ZERO, ONE, ONE, ZERO};
    for (int i = 0; i < 256; i++) {
        if (s[i / 8] >> (i & 7) & 1) p = sum(p, q);
        q = sum(q, q);
    }
    return p;
}
static std::array<uint8_t, 32> pack(const Point &p) {
    // 1/z, as z to the power p - 2.
    Num inverse = p[2];
    for (int a = 253; a >= 0; a--) {
        inverse = inverse * inverse;
        if (a != 2 && a != 4) inverse = inverse * p[2];
    }
    auto out = pack(p[1] * inverse);
    out[31] ^= (pack(p[0] * inverse)[0] & 1) << 7;
    return out;
}
/// The point behind a public key, turned to its negative.
static bool unpack(Point &r, const uint8_t *key) {
    r[2] = ONE;
    for (int i = 0; i < 16; i++) r[1][i] = key[2 * i] + ((int64_t)key[2 * i + 1] << 8);
    r[1][15] &= 0x7fff;
    const Num square = r[1] * r[1], num = square - ONE, den = ONE + square * D;
    const Num den2 = den * den, den6 = den2 * den2 * den2;
    Num t = den6 * num * den, base = t;
    for (int a = 250; a >= 0; a--) {
        t = t * t;
        if (a != 1) t = t * base;
    }
    r[0] = t * num * den * den * den;
    if (pack(r[0] * r[0] * den) != pack(num)) r[0] = r[0] * I;
    if (pack(r[0] * r[0] * den) != pack(num)) return false;
    if ((pack(r[0])[0] & 1) == key[31] >> 7) r[0] = ZERO - r[0];
    r[3] = r[0] * r[1];
    return true;
}
static const int64_t ORDER[32] = {0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde, 0x14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10};
static void reduce(const std::string &hash, uint8_t (&r)[32]) {
    int64_t x[64];
    for (int i = 0; i < 64; i++) x[i] = (uint8_t)hash[i];
    for (int i = 63; i >= 32; i--) {
        int64_t c = 0;
        int j = i - 32;
        for (; j < i - 12; j++) {
            x[j] += c - 16 * x[i] * ORDER[j - (i - 32)];
            c = (x[j] + 128) >> 8;
            x[j] -= c * 256;
        }
        x[j] += c;
        x[i] = 0;
    }
    int64_t c = 0;
    for (int j = 0; j < 32; j++) {
        x[j] += c - (x[31] >> 4) * ORDER[j];
        c = x[j] >> 8;
        x[j] &= 255;
    }
    for (int j = 0; j < 32; j++) x[j] -= c * ORDER[j];
    for (int i = 0; i < 32; i++) {
        x[i + 1] += x[i] >> 8;
        r[i] = (uint8_t)(x[i] & 255);
    }
}
/// `key` is 32 bytes and `signature` 64, as they are.
bool signed_by(std::string_view key, std::string_view signature, std::string_view data) {
    if (key.size() != 32 || signature.size() != 64) return false;
    // The second half has to be below the group's order, or one signature could be written two ways.
    for (int i = 31; i >= 0; i--) {
        const int64_t s = (uint8_t)signature[32 + i];
        if (s < ORDER[i]) break;
        if (s > ORDER[i] || i == 0) return false;
    }
    Point q;
    if (!unpack(q, reinterpret_cast<const uint8_t *>(key.data()))) return false;
    uint8_t h[32], s[32];
    reduce(digest(L"SHA512", std::string(signature.substr(0, 32)).append(key).append(data)), h);
    memcpy(s, signature.data() + 32, 32);
    const auto r = pack(sum(times(q, h), times({X, Y, ONE, X * Y}, s)));
    return memcmp(r.data(), signature.data(), 32) == 0;
}

bool newer(const std::string &version, const std::string &than) {
    auto parts = [](std::string v) {
        std::array<int, 4> out{};
        if (v.starts_with('v')) v.erase(0, 1);
        // A trial version ("1.3.0-beta") comes before the finished one.
        out[3] = v.find('-') == v.npos;
        sscanf_s(v.c_str(), "%d.%d.%d", &out[0], &out[1], &out[2]);
        return out;
    };
    return parts(version) > parts(than);
}

/// Checks a downloaded file against the release's signature and the version it was announced as.
void check_signature(const std::string &data, const std::string &signature, const std::string &version, const std::string &trusted) {
    const auto wrong = Fail("The update is not signed by Cadence, so it was not installed");
    const auto key = split(decode64(trusted), '\n'), lines = split(decode64(signature), '\n');
    if (key.size() < 2 || lines.size() < 4) throw wrong;
    const auto owner = decode64(trim(key[1])), first = decode64(trim(lines[1])), second = decode64(trim(lines[3]));
    auto comment = lines[2];
    if (!comment.empty() && comment.back() == '\r') comment.pop_back();
    if (!comment.starts_with("trusted comment: ")) throw wrong;
    comment.erase(0, 17);
    // Two letters for the kind, eight bytes to name the key, then the key or signature.
    if (owner.size() != 42 || first.size() != 74 || owner.substr(2, 8) != first.substr(2, 8)) throw wrong;
    const auto by = owner.substr(10), signature_only = first.substr(10);
    const bool hashed = first.starts_with("ED");
    if (!hashed && !first.starts_with("Ed")) throw wrong;
    if (!signed_by(by, signature_only, hashed ? blake2b(data) : data) || !signed_by(by, second, signature_only + comment)) throw wrong;
    for (auto &part : split(comment, '\t'))
        if (part.starts_with("version:")) {
            const auto told = trim(part.substr(8));
            if (newer(told, version) || newer(version, told)) throw wrong;
        }
}

static json found;

json check_update() {
    found = nullptr;
    const auto got = fetch({.url = UPDATE_URL, .headers = {{"Accept", "application/json"}}, .seconds = 30});
    if (got.status == 204) return {};
    if (got.status != 200) throw Fail("Could not fetch a valid release JSON from the remote");
    const json release = json::parse(got.body);
    auto version = text(release, "version");
    if (version.starts_with('v')) version.erase(0, 1);
    if (!newer(version, VERSION)) return {};
    auto &platforms = at(release, "platforms");
    auto &build = at(platforms, "windows-x86_64-nsis").is_object() ? at(platforms, "windows-x86_64-nsis") : at(platforms, "windows-x86_64");
    if (text(build, "url").empty() || text(build, "signature").empty()) throw Fail("The update has no Windows version");
    found = {{"url", text(build, "url")}, {"signature", text(build, "signature")}, {"version", version}};
    return {{"rid", 1}, {"currentVersion", VERSION}, {"version", version}, {"date", at(release, "pub_date")}, {"body", at(release, "notes")}, {"rawJson", release}};
}

void install_update() {
    if (!found.is_object()) throw Fail("There is no update");
    const auto version = text(found, "version");
    const auto got = fetch({.url = text(found, "url"), .headers = {{"Accept", "application/octet-stream"}}, .seconds = 900});
    if (got.status != 200) throw Fail("Download request failed with status: " + std::to_string(got.status));
    check_signature(got.body, text(found, "signature"), version, UPDATE_KEY);
    // A folder of its own that did not exist before, so nothing can be waiting in it.
    const fs::path folder = fs::temp_directory_path() / ("Cadence-" + std::to_string(GetCurrentProcessId()) + "-" + std::to_string(GetTickCount64()) + "-updater");
    if (!fs::create_directory(folder)) throw Fail("The update could not be saved");
    const fs::path file = folder / "Cadence-installer.exe";
    if (!got.body.starts_with("MZ") || !write_file(file, got.body)) throw Fail("The update could not be saved");
    if ((INT_PTR)ShellExecuteW(nullptr, L"open", file.c_str(), L"/P /UPDATE /R /ARGS", nullptr, SW_SHOW) <= 32) throw Fail("The update could not be started");
}
