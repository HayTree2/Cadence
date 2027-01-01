// The engine's own checks. Each stands on its own; the first failure ends the program.
#include "audio.h"
#include "engine.h"
#include "glide.h"
#include <wincodec.h>
#include <wrl/client.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <numbers>
#include <thread>
#include <unordered_set>

#define CHECK(ok) do { if (!(ok)) { printf("FAILED line %d: %s\n", __LINE__, #ok); exit(1); } } while (0)
template <class Work> static bool fails(Work work) {
    try { work(); } catch (const Fail &) { return true; }
    return false;
}

static constexpr float PI = std::numbers::pi_v<float>;
static constexpr unsigned RATE = 44100;

struct Samples : Source {
    std::vector<float> all;
    size_t at = 0;
    Samples(unsigned width, std::vector<float> sound) : all(std::move(sound)) { channels = width; }
    size_t read(float *out, size_t frames) override {
        const size_t n = std::min(frames, (all.size() - at) / channels);
        std::copy_n(all.data() + at, n * channels, out);
        at += n * channels;
        return n;
    }
    void seek(double seconds) override { at = std::min(all.size(), (size_t)(seconds * rate) * channels); }
};
static std::vector<float> take(Source &from, size_t frames) {
    std::vector<float> out(frames * from.channels);
    out.resize(from.read(out.data(), frames) * from.channels);
    return out;
}
static std::vector<float> everything(Source &from) {
    std::vector<float> out;
    for (;;) {
        auto part = take(from, 1000);
        if (part.empty()) return out;
        out.insert(out.end(), part.begin(), part.end());
    }
}
static std::vector<float> left(const std::vector<float> &both) {
    std::vector<float> out;
    for (size_t i = 0; i < both.size(); i += 2) out.push_back(both[i]);
    return out;
}
static float jump(const std::vector<float> &sound) {
    float most = 0;
    for (size_t i = 1; i < sound.size(); i++) most = std::max(most, std::abs(sound[i] - sound[i - 1]));
    return most;
}

static void effects() {
    std::vector<float> song;
    for (unsigned i = 0; i < RATE * 4; i++) song.insert(song.end(), 2, .4f * std::sin(2 * PI * 440 * (float)i / RATE));
    auto clock = std::make_shared<std::atomic<double>>(0);
    auto playing = [&](const std::vector<float> &sound) { return with_effects(std::make_unique<Samples>(2, sound), clock); };

    set_effects(1, 1, 0, 0, 0);
    CHECK(everything(*playing(song)) == song); // An untouched song comes out exactly as it went in.

    struct { float speed, tape, pitch, length, hertz; } cases[] = {{1.5f, 1, 0, 4 / 1.5f, 440}, {.75f, 1, 0, 4 / .75f, 440}, {1, 1.25f, 0, 4 / 1.25f, 550},
                                                                  {1, .8f, 0, 5, 352}, {1, 1, 12, 4, 880}, {1, 1, -12, 4, 220}};
    for (auto &c : cases) {
        set_effects(c.speed, c.tape, c.pitch, 0, 0);
        const auto heard = left(everything(*playing(song)));
        const std::vector<float> middle(heard.begin() + heard.size() / 4, heard.begin() + heard.size() * 3 / 4);
        int rises = 0;
        for (size_t i = 1; i < middle.size(); i++) rises += middle[i - 1] <= 0 && middle[i] > 0;
        const float length = (float)heard.size() / RATE, hertz = (float)rises * RATE / middle.size();
        printf("speed %.2f tape %.2f pitch %+.0f: %.3f s, %.1f Hz, jump %.4f, clock %.3f\n", c.speed, c.tape, c.pitch, length, hertz, jump(middle), clock->load());
        CHECK(std::abs(length - c.length) < .12f);
        CHECK(std::abs(hertz - c.hertz) < c.hertz * .01f);
        CHECK(jump(middle) < .4f * 2 * PI * c.hertz / RATE * 1.4f); // A click would be far steeper than the tone itself.
        CHECK(std::abs(*clock - 4) < .15);
    }

    // After a short sound the room still rings; without reverb there is silence.
    std::vector<float> clap(RATE * 2);
    std::fill_n(clap.begin(), 200, .8f);
    auto ring = [&](float amount) {
        set_effects(1, 1, 0, amount, 0);
        const auto all = everything(*playing(clap));
        float most = 0;
        for (size_t i = RATE / 2; i < RATE; i++) most = std::max(most, std::abs(all[i]));
        return most;
    };
    CHECK(ring(0) == 0);
    CHECK(ring(.6f) > .001f && ring(.6f) < 1);

    // Changing it while playing, and seeking.
    set_effects(1, 1, 0, 0, 0);
    auto source = playing(song);
    auto heard = take(*source, RATE / 2);
    const float sets[][3] = {{1, .8f, 0}, {1.3f, 1, 0}, {1, 1, 0}, {1, 1, 3}, {1, 1, 0}};
    for (auto &s : sets) {
        set_effects(s[0], s[1], s[2], 0, 0);
        const auto more = take(*source, RATE / 4);
        heard.insert(heard.end(), more.begin(), more.end());
    }
    printf("changing while playing: biggest jump %.4f\n", jump(left(heard)));
    CHECK(jump(left(heard)) < .06f);
    source->seek(3);
    CHECK(std::abs((float)everything(*source).size() / 2 / RATE - 1) < .05f);
}

static void equalizer() {
    auto tone = [](float hertz, float loud) {
        std::vector<float> all;
        for (unsigned i = 0; i < RATE; i++) all.push_back(loud * std::sin(2 * PI * hertz * (float)i / RATE));
        return everything(*with_equalizer(std::make_unique<Samples>(1, all)));
    };
    auto loudness = [&](float hertz) {
        const auto all = tone(hertz, .1f);
        float sum = 0;
        for (size_t i = RATE / 2; i < all.size(); i++) sum += all[i] * all[i];
        return std::sqrt(sum / (RATE / 2));
    };
    set_equalizer({0, 0, 0, 0, 0});
    const float flat = loudness(60);
    set_equalizer({9, 0, 0, 0, 0});
    // The boosted band gets louder; the rest is turned down a little to make room.
    const float bass = loudness(60) / flat, mids = loudness(3600) / flat;
    printf("60 Hz x%.2f, 3600 Hz x%.2f\n", bass, mids);
    CHECK(bass > 1.3f);
    CHECK(mids > .55f && mids < .65f);
    for (float x : tone(60, 1)) CHECK(std::abs(x) <= 1); // A full-scale song never goes past full scale.
    set_equalizer({0, 0, 0, 0, 0});
}

static void scanner() {
    CHECK(album_position(2, 3, "a.mp3") == 2003);
    CHECK(album_position(0, 0, "03 - Song.mp3") == 1003);
    CHECK(album_position(0, 0, "7. Song.mp3") == 1007);
    CHECK(album_position(0, 0, "Song 2.mp3") == 0);
    CHECK(album_position(0, 0, "1999.mp3") == 0);
    for (auto name : {"a.MP3", "b.flac", "a.wav", "x.Ogg", "a.m4a"}) CHECK(supported(name));
    CHECK(!supported("x.mp4"));

    const auto folder = fs::temp_directory_path();
    auto width = [](const fs::path &file) {
        Microsoft::WRL::ComPtr<IWICImagingFactory> wic;
        Microsoft::WRL::ComPtr<IWICBitmapDecoder> decoder;
        Microsoft::WRL::ComPtr<IWICBitmapFrameDecode> frame;
        UINT w = 0, h = 0;
        CHECK(SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic))));
        CHECK(SUCCEEDED(wic->CreateDecoderFromFilename(file.c_str(), nullptr, GENERIC_READ, WICDecodeMetadataCacheOnDemand, &decoder)));
        CHECK(SUCCEEDED(decoder->GetFrame(0, &frame)));
        frame->GetSize(&w, &h);
        return w;
    };
    CHECK(thumbnail("not an image", folder).empty());
    const fs::path icon = "src-tauri/icons/icon.png", little = thumbnail(read_file(icon), folder);
    CHECK(!little.empty() && width(little) <= 180);
    CHECK(width(little.parent_path() / (little.stem().string() + "-full.jpg")) == std::min(width(icon), 960u));
}

static void words() {
    const std::vector<json> two{{{"duration", 300}, {"syncedLyrics", "[00:01.00]long"}, {"plainLyrics", "long"}}, {{"duration", 181}, {"syncedLyrics", "[00:01.00]right"}, {"plainLyrics", "right"}}};
    CHECK(pick_lyrics(two, 180) == "[00:01.00]right"); // Timed words need a matching length.
    CHECK(pick_lyrics(two, 100) == "long");
    const std::string good = "[00:01.00]one\n[03:00.00]two";
    const std::vector<json> four{{{"duration", 180}, {"syncedLyrics", "[00:01.00]b!tch sh!t a*s\n[03:00.00]two"}}, {{"duration", 180}, {"syncedLyrics", "[00:01.00]early\n[02:30.00]two"}},
                                 {{"duration", 180}, {"syncedLyrics", good}}, {{"duration", 180}, {"syncedLyrics", good}}};
    CHECK(pick_lyrics(four, 180) == good);

    const auto song = fs::temp_directory_path() / "cadence-lyrics-test.mp3", beside = fs::path(song).replace_extension(".lrc");
    CHECK(write_file(beside, "[00:02.00]hello"));
    CHECK(find_lyrics(song) == json("[00:02.00]hello"));
    CHECK(fs::remove(beside));

    CHECK(lastfm_signature({{"b", "2"}, {"a", "1"}}, "s") == hex(digest(L"MD5", "a1b2s")));
    CHECK(hex(digest(L"MD5", "")) == "d41d8cd98f00b204e9800998ecf8427e");
}

static void media() {
    const auto root = fs::temp_directory_path() / ("cadence-media-" + std::to_string(GetCurrentProcessId())), folder = root / "media", clip = root / "clip.MP4", note = root / "note.txt";
    fs::create_directories(root);
    CHECK(write_file(clip, "film") && write_file(note, "text"));
    CHECK(fails([&] { keep_media(folder, note); }));
    const fs::path copy = keep_media(folder, clip);
    CHECK(copy.extension() == ".mp4" && read_file(copy) == "film");
    drop_media(folder, clip);
    drop_media(folder, "..");
    CHECK(fs::exists(clip) && fs::exists(copy));
    drop_media(folder, copy);
    CHECK(!fs::exists(copy) && fs::exists(clip));
    // What the page cannot show becomes a JPEG; what is no picture at all leaves nothing behind.
    std::string dot("BM\x3a\0\0\0\0\0\0\0\x36\0\0\0\x28\0\0\0\1\0\0\0\1\0\0\0\1\0\x18", 29);
    dot.resize(58);
    const fs::path scan_ = root / "photo.TIF", fake = root / "fake.heic";
    CHECK(write_file(scan_, dot) && write_file(fake, "text"));
    const fs::path shown = keep_media(folder, scan_);
    CHECK(shown.extension() == ".jpg" && read_file(shown).starts_with("\xff\xd8"));
    CHECK(fails([&] { keep_media(folder, fake); }));
    drop_media(folder, shown);
    CHECK(fs::is_empty(folder) && fs::remove(scan_) && fs::remove(fake));
    CHECK(fs::remove(clip) && fs::remove(note) && fs::remove(folder) && fs::remove(root));
}

static void drag() {
    double at = 0;
    for (int i = 0; i < 3; i++) {
        const double next = ease(at, 300, 1 / 60.);
        CHECK(next > at && next < 300);
        at = next;
    }
    for (int i = 0; i < 60; i++) at = ease(at, 300, 1 / 60.);
    CHECK(at == 300);
    // Two short frames cover the same ground as one long one.
    CHECK(std::abs(ease(0, 300, .02) - ease(ease(0, 300, .01), 300, .01)) < 1e-6);
}

static uint64_t sample_hash(const std::vector<float> &samples) {
    uint64_t hash = 14695981039346656037ull;
    const auto *bytes = reinterpret_cast<const unsigned char *>(samples.data());
    for (size_t i = 0; i < samples.size() * sizeof(float); i++) hash = (hash ^ bytes[i]) * 1099511628211ull;
    return hash;
}

static void system_audio() {
    using clock = std::chrono::steady_clock;
    using milliseconds = std::chrono::duration<double, std::milli>;
    set_effects(1, 1, 0, 0, 0);
    set_equalizer({0, 0, 0, 0, 0});
    // Simulate a partial decoder batch, a dry callback and recovery. The
    // effects chain must preserve the partial batch without advancing the clock.
    struct Delayed : Samples {
        using Samples::Samples;
        unsigned reads = 0;
        bool buffering() const override { return reads <= 2; }
        size_t read(float *out, size_t frames) override {
            ++reads;
            if (reads == 2) return 0;
            return Samples::read(out, reads == 1 ? std::min(frames, size_t(123)) : frames);
        }
    };
    std::vector<float> ramp(1536);
    for (size_t i = 0; i < ramp.size(); ++i) ramp[i] = (float)i / 2048;
    auto position = std::make_shared<std::atomic<double>>(0);
    auto delayed = with_equalizer(with_effects(std::make_unique<Delayed>(1, ramp), position));
    for (int i = 0; i < 2; ++i) {
        CHECK(take(*delayed, 1024).empty() && delayed->buffering());
        CHECK(position->load() == 0);
    }
    CHECK(everything(*delayed) == ramp && !delayed->buffering());
    // A dry callback in the middle of an Opus packet must preserve every sample.
    auto encoded = with_bitrate(std::make_unique<Delayed>(1, ramp));
    CHECK(take(*encoded, 1024).empty() && encoded->buffering());
    const auto expected = everything(*with_bitrate(std::make_unique<Samples>(1, ramp)));
    CHECK(!expected.empty() && everything(*encoded) == expected && !encoded->buffering());
    encoded = with_bitrate(std::make_unique<Delayed>(1, ramp));
    CHECK(take(*encoded, 1024).empty() && encoded->buffering());
    encoded->seek(0);
    CHECK(!encoded->buffering() && everything(*encoded) == expected);
    const auto folder = local() / "audio";
    for (const char *name : {"VhEoCOWUtcU-a.m4a", "P861nSghLeU-a.m4a"}) {
        const auto file = folder / name;
        if (!fs::exists(file)) {
            printf("system audio: %s not present; skipped\n", name);
            continue;
        }
        const auto opened = clock::now();
        auto raw = open_song(file);
        const double open_ms = milliseconds(clock::now() - opened).count(), duration = raw->length();
        const unsigned rate = raw->rate, channels = raw->channels;
        CHECK(rate && channels && std::abs(duration - (name[0] == 'V' ? 547.733 : 161.905)) < .1);
        auto song = with_equalizer(with_effects(std::move(raw), std::make_shared<std::atomic<double>>(0)));
        std::vector<float> out(1024 * channels);
        const size_t midpoint = (size_t)(duration * rate / 2) / 1024 * 1024;
        std::vector<float> reference;
        std::unordered_set<uint64_t> chunks;
        size_t total = 0, calls = 0, repeated = 0, late = 0;
        double longest = 0, spent = 0;
        for (;;) {
            const auto before = clock::now();
            const size_t got = song->read(out.data(), 1024);
            const double elapsed = milliseconds(clock::now() - before).count();
            if (!got) break;
            CHECK(got <= 1024);
            if (total == midpoint + 4096) reference = out;
            calls++;
            total += got;
            CHECK(total <= (duration + 1) * rate);
            spent += elapsed;
            longest = std::max(longest, elapsed);
            late += elapsed > 1024 * 1000. / rate;
            out.resize(got * channels);
            CHECK(std::all_of(out.begin(), out.end(), [](float x) { return std::isfinite(x); }));
            repeated += !chunks.insert(sample_hash(out)).second;
            out.resize(1024 * channels);
        }
        printf("system audio %s: %.3f s reported, %.3f s decoded, %u Hz x %u; open %.2f ms; %zu reads avg %.3f ms max %.3f ms, %zu late, %zu repeated chunks\n",
               name, duration, (double)total / rate, rate, channels, open_ms, calls, spent / std::max(calls, size_t(1)), longest, late, repeated);
        printf("decoded %zu frames\n", total);
        CHECK(std::abs((double)total / rate - duration) < .1 && repeated == 0);
        CHECK(reference.size() == out.size());
        // Allow the AAC decoder to warm up before comparing the same passage.
        song->seek((double)midpoint / rate);
        CHECK(take(*song, 4096).size() == 4096 * channels);
        const auto middle = take(*song, 1024);
        CHECK(middle.size() == reference.size());
        // A source reader may round its timestamp to a neighbouring frame.
        double power = 0, difference = 1e30;
        int lag = 0;
        for (int offset = -2; offset <= 2; ++offset) {
            double squared = 0;
            power = 0;
            for (size_t i = 2 * channels; i < middle.size() - 2 * channels; ++i) {
                const double delta = middle[i + (ptrdiff_t)offset * channels] - reference[i];
                squared += delta * delta;
                power += reference[i] * reference[i];
            }
            if (squared < difference) { difference = squared; lag = offset; }
        }
        printf("system audio %s: midpoint seek offset %d frames, relative error %.6f\n", name, lag, std::sqrt(difference / power));
        CHECK(power > 0 && difference < .01 * power);

        auto paced = with_equalizer(with_effects(open_song(file, true), std::make_shared<std::atomic<double>>(0)));
        const auto interval = std::chrono::duration<double>(1024. / paced->rate);
        size_t short_reads = 0, paced_late = 0;
        double paced_longest = 0, paced_total = 0;
        auto next = clock::now();
        for (int i = 0; i < 120; i++) {
            next += std::chrono::duration_cast<clock::duration>(interval);
            std::this_thread::sleep_until(next);
            const auto before = clock::now();
            const size_t got = paced->read(out.data(), 1024);
            const double elapsed = milliseconds(clock::now() - before).count();
            paced_total += elapsed;
            short_reads += got < 1024;
            paced_late += elapsed > 1024 * 1000. / paced->rate;
            paced_longest = std::max(paced_longest, elapsed);
        }
        printf("system audio %s: paced pass %zu short reads, %zu over budget, avg %.4f ms max %.3f ms\n", name, short_reads, paced_late, paced_total / 120, paced_longest);
        CHECK(!short_reads);
        paced->seek(duration * .9);
        paced->seek(1);
        size_t after = 0;
        const auto deadline = clock::now() + std::chrono::seconds(3);
        while (after < rate && clock::now() < deadline) {
            const auto got = paced->read(out.data(), 1024);
            if (got < 1024) { CHECK(paced->buffering()); Sleep(1); }
            after += got;
        }
        CHECK(after >= rate);
    }
}

static void youtube_fallback() {
    // Refusal text is recognised regardless of case or apostrophe; ordinary failures are not.
    CHECK(youtube_bot_check("ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies"));
    CHECK(youtube_bot_check("Sign in to confirm you\xE2\x80\x99re not a bot"));
    CHECK(youtube_bot_check("ERROR: [youtube] abc: CAPTCHA challenge"));
    CHECK(!youtube_bot_check("ERROR: Video unavailable"));
    CHECK(!youtube_bot_check("ERROR: Requested format is not available"));

    std::vector<std::string> tried, visitors;
    int freshCalls = 0;
    auto fresh = [&] {
        freshCalls++;
        return "visitor-" + std::to_string(freshCalls);
    };
    long long until = 0;

    // Success on the first client makes no more attempts.
    auto success = [&](const YoutubeAttempt &attempt) -> YoutubeAnswer {
        tried.push_back(attempt.client);
        visitors.push_back(attempt.visitor);
        return {true, "sound", ""};
    };
    CHECK(youtube_try_clients(success, fresh, 1000, until) == "sound");
    CHECK((tried == std::vector<std::string>{"visionos"}) && visitors == std::vector<std::string>{""} && freshCalls == 0 && until == 0);

    // Bot refusals rotate through the clients, asking for fresh visitor data each time.
    tried.clear();
    visitors.clear();
    freshCalls = 0;
    auto refuseFirstTwo = [&](const YoutubeAttempt &attempt) -> YoutubeAnswer {
        tried.push_back(attempt.client);
        visitors.push_back(attempt.visitor);
        if (attempt.client == "visionos" || attempt.client == "android_vr") return {false, "", "Sign in to confirm you're not a bot"};
        return {true, "sound", ""};
    };
    CHECK(youtube_try_clients(refuseFirstTwo, fresh, 1000, until) == "sound");
    CHECK((tried == std::vector<std::string>{"visionos", "android_vr", "tv"}));
    CHECK((visitors == std::vector<std::string>{"", "visitor-1", "visitor-2"}));
    CHECK(freshCalls == 2 && until == 0);

    // When every client is refused the shared cooldown starts for three minutes.
    tried.clear();
    visitors.clear();
    freshCalls = 0;
    until = 0;
    auto refuseAll = [&](const YoutubeAttempt &attempt) -> YoutubeAnswer {
        tried.push_back(attempt.client);
        visitors.push_back(attempt.visitor);
        return {false, "", "ERROR: Sign in to confirm you\xE2\x80\x99re not a bot"};
    };
    bool refused = false;
    try { youtube_try_clients(refuseAll, fresh, 1000, until); } catch (const Fail &error) { refused = std::string(error.what()).find("YouTube bot check: try again in 180s") != std::string::npos; }
    CHECK(refused && until == 1180 && freshCalls == 3);
    CHECK((tried == std::vector<std::string>{"visionos", "android_vr", "tv", ""}));
    CHECK((visitors == std::vector<std::string>{"", "visitor-1", "visitor-2", "visitor-3"}));

    // During cooldown no client or visitor is asked again.
    int coldCalls = 0;
    auto never = [&](const YoutubeAttempt &) -> YoutubeAnswer {
        coldCalls++;
        return {true, "sound", ""};
    };
    bool cooling = false;
    until = 1180;
    try { youtube_try_clients(never, fresh, 1050, until); } catch (const Fail &error) { cooling = std::string(error.what()).find("YouTube bot check: try again in 130s") != std::string::npos; }
    CHECK(cooling && coldCalls == 0 && until == 1180);

    // If fresh visitor data cannot be fetched, the next client is still tried.
    tried.clear();
    visitors.clear();
    until = 0;
    int askedForVisitor = 0;
    auto freshOnce = [&] {
        askedForVisitor++;
        if (askedForVisitor == 1) throw Fail("YouTube visitor request failed");
        return std::string("visitor-ok");
    };
    auto failThenSucceed = [&](const YoutubeAttempt &attempt) -> YoutubeAnswer {
        tried.push_back(attempt.client);
        visitors.push_back(attempt.visitor);
        if (attempt.client == "visionos") return {false, "", "not a bot"};
        if (attempt.client == "android_vr") return {false, "", "Sign in to confirm you're not a bot"};
        return {true, "sound", ""};
    };
    CHECK(youtube_try_clients(failThenSucceed, freshOnce, 1000, until) == "sound");
    CHECK((tried == std::vector<std::string>{"visionos", "tv"}) && (visitors == std::vector<std::string>{"", "visitor-ok"}));

    // An ordinary failure from the quick client keeps the old single fallback to yt-dlp's default.
    tried.clear();
    visitors.clear();
    freshCalls = 0;
    until = 0;
    auto ordinary = [&](const YoutubeAttempt &attempt) -> YoutubeAnswer {
        tried.push_back(attempt.client);
        visitors.push_back(attempt.visitor);
        if (attempt.client == "visionos") return {false, "", "ERROR: network unreachable"};
        return {true, "sound", ""};
    };
    CHECK(youtube_try_clients(ordinary, fresh, 1000, until) == "sound");
    CHECK((tried == std::vector<std::string>{"visionos", ""}) && (visitors == std::vector<std::string>{"", ""}));
    CHECK(freshCalls == 0 && until == 0);

    // Two songs at once: one that fails for another reason does not end the wait the other began.
    std::atomic<long long> wait{0};
    youtube_settle(wait, false, 1000, 1180);
    CHECK(wait == 1180);
    youtube_settle(wait, false, 1001, 0);
    youtube_settle(wait, false, 1001, 1100);
    CHECK(wait == 1180);
    youtube_settle(wait, true, 1001, 0);
    CHECK(wait == 0);
}

static void streams() {
    const json s = parse_stream("213.4\nA title\r\nof two lines\nNA\nhttps://example.com/a?expire=5\n");
    CHECK(text(s, "title") == "A title of two lines" && text(s, "artist").empty() && s["duration"] == 213 && text(s, "url") == "https://example.com/a?expire=5");
    CHECK(!s.contains("picture"));
    const json both = parse_stream("213\nTitle\nArtist\nhttps://example.com/sound\n213\nTitle\nArtist\nhttps://example.com/picture\n");
    CHECK(text(both, "title") == "Title" && text(both, "artist") == "Artist" && text(both, "url") == "https://example.com/sound" && text(both, "picture") == "https://example.com/picture");
    CHECK(fails([] { parse_stream("213\nTitle\nArtist"); }));
    CHECK(fails([] { youtube_cached_file("..\\..\\secret"); }));
    CHECK(youtube_kept_file("..\\..\\secret").empty() && youtube_kept_file("neverheard0").empty());
    CHECK(fails([] { keep_sound("..\\x", "mp3", {"https://cf-media.sndcdn.com/a"}); }));
    for (const char *url : {"http://cf-media.sndcdn.com/a", "https://example.com/.sndcdn.com", "https://evilsndcdn.com/a", "https://a@127.0.0.1/.sndcdn.com"})
        CHECK(fails([&] { keep_sound("neverheard0", "mp3", {url}); }));
    // A program started ahead waits for its input, and a failing one says why.
    const auto sorter = start("C:/Windows/System32/sort.exe", {});
    CHECK(sorter("b\r\na\r\n") == "a\r\nb\r\n");
    CHECK(run("C:/Windows/System32/sort.exe", {}).empty());
}

static std::string bytes(std::string_view hexes) {
    std::string out;
    for (size_t i = 0; i < hexes.size(); i += 2) out += (char)std::stoi(std::string(hexes.substr(i, 2)), nullptr, 16);
    return out;
}
// A one-second synthetic tone with a fragmented MP4 priming edit.
static void moved_start() {
    const fs::path fixture = "native/tests/moved-start.m4a";
    auto song = open_song(fixture);
    const auto whole = everything(*song);
    CHECK(std::abs((double)whole.size() / song->channels / song->rate - 1) < .1);
    CHECK(*std::max_element(whole.begin(), whole.end()) > .05f);
    song->seek(.5);
    CHECK(std::abs((double)everything(*song).size() / song->channels / song->rate - .5) < .1);
    // Exercise the realtime worker and its asynchronous seek through the full chain.
    auto live = with_equalizer(with_effects(with_bitrate(open_song(fixture, true)), std::make_shared<std::atomic<double>>(0)));
    CHECK(live->rate == 48000 && live->channels == 2);
    CHECK(take(*live, 1024).size() == 2048);
    live->seek(.25);
    live->seek(.5);
    size_t frames = 0;
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(3);
    do {
        const auto part = take(*live, 1024);
        frames += part.size() / 2;
        if (part.empty() && !live->buffering()) break;
        if (live->buffering()) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        CHECK(std::chrono::steady_clock::now() < deadline);
    } while (true);
    CHECK(std::abs(frames / 48000. - .5) < .1);
    const auto empty = fs::temp_directory_path() / ("cadence-empty-" + std::to_string(GetCurrentProcessId()) + ".m4a");
    CHECK(write_file(empty, read_file(fixture).substr(0, 700)));
    const bool rejected = fails([&] { open_song(empty); });
    fs::remove(empty);
    CHECK(rejected);
}

static void bitrates() {
    std::vector<float> song;
    unsigned seed = 1;
    const auto noise = [&] { return (float)((seed = seed * 1103515245 + 12345) >> 16 & 32767) / 32767 - .5f; };
    for (unsigned i = 0; i < 48000 * 3; i++) for (int side = 0; side < 2; side++) song.push_back(.2f * noise() + .2f * std::sin(2 * PI * 440 * (float)i / 48000));
    const auto plain = [&](unsigned rate = 48000) {
        auto s = std::make_unique<Samples>(2, song);
        s->rate = rate;
        return s;
    };
    float before = 1e9f;
    for (int wanted : {64, 100, 128, 204, 320, 364}) {
        audio_quality(wanted);
        size_t bytes = 0;
        const auto heard = everything(*with_bitrate(plain(), &bytes));
        float off = 0;
        CHECK(heard.size() == song.size());
        for (size_t i = 0; i < song.size(); i++) off += (heard[i] - song[i]) * (heard[i] - song[i]);
        const double real = bytes * 8 / 1000. / std::ceil((48000 * 3 + 312) / 960.) / .02;
        printf("asked %d kbps, got %.1f, difference from the song %.4f\n", wanted, real, std::sqrt(off / song.size()));
        CHECK(std::abs(real - wanted) < .5);
        CHECK(off < before);
        before = off;
    }
    CHECK(std::sqrt(before / song.size()) < .03f);
    size_t bytes = 0;
    auto playing = with_bitrate(plain(44100), &bytes);
    audio_quality(64);
    take(*playing, 48000);
    const size_t low = bytes;
    audio_quality(364);
    take(*playing, 48000);
    CHECK((bytes - low) > low * 5);
    // A 10 kHz tone is gone at 120 kbps, back at once at 364, and a change leaves no click.
    std::vector<float> high;
    for (unsigned i = 0; i < 48000; i++) for (int side = 0; side < 2; side++) high.push_back(.2f * std::sin(2 * PI * 10000 * (float)i / 48000));
    auto tone = with_bitrate(std::make_unique<Samples>(2, high));
    const auto loudest = [&] {
        float most = 0;
        for (const float x : take(*tone, 4800)) most = std::max(most, std::abs(x));
        return most;
    };
    audio_quality(120);
    loudest();
    CHECK(loudest() < .01f);
    audio_quality(364);
    const float back = loudest();
    CHECK(back > .18f && back < .25f);
    audio_quality(120);
    CHECK(loudest() < .25f && loudest() < .01f);
    audio_quality(364);
    playing->seek(2);
    CHECK(std::abs((double)everything(*playing).size() / 2 / 48000 - (48000 * 3 / 44100. - 2)) < .01);
}

static void updates() {
    CHECK(newer("1.10.0", "1.9.9") && newer("v2.0.0", "1.2.0") && newer("1.2.0", "1.2.0-beta") && !newer("1.2.0", "1.2.0") && !newer("1.1.9", "1.2.0") && !newer("", "1.2.0"));
    // The first three examples of RFC 8032.
    const char *known[][3] = {
        {"d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "", "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"},
        {"3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c", "72", "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00"},
        {"fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025", "af82", "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a"}};
    for (auto &[key, data, signature] : known) {
        CHECK(signed_by(bytes(key), bytes(signature), bytes(data)));
        CHECK(!signed_by(bytes(key), bytes(signature), bytes(data) + "x"));
        for (int at : {0, 31, 32, 63}) {
            auto changed = bytes(signature);
            changed[at] ^= 1;
            CHECK(!signed_by(bytes(key), changed, bytes(data)));
        }
    }
    // Signed by Tauri's own signer, with a key made for this test.
    const std::string key = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDU5NjJCMUQyOTUxNzFCMjMKUldRakd4ZVYwckZpV1YrVDdZeGtmTy9uU1NhMmk2eG9QamRJb1NhZ0dOQTR0SkhwcXM0enVWUlIK",
                      signature = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVRakd4ZVYwckZpV1dZamdRalp6Qm9KYnBnMVBKa2dMVm1mMmIyYTBlNzhTUVdSY0w3Tk5OWGJXaHdjUzl3SWN6eHB4amYvc2pjak42SEZKR1Z6d2VKM093cytaSEU3M2d3PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4NzI4MzM5CWZpbGU6YXBwLmV4ZQl2ZXJzaW9uOjEuMy4wCkhwV01PZW1pbTNNYzJLK3pNTmJvQUJhVWxXajI2OHNXNXcvWTZoZE04WGUzNTZHSmRXQnFScW9kbzRtenp5MHJiR0VLVittbFJYeE80R1MvQUZmZkF3PT0K";
    check_signature("cadence update", signature, "1.3.0", key);
    CHECK(fails([&] { check_signature("cadence updatE", signature, "1.3.0", key); }));
    CHECK(fails([&] { check_signature("cadence update", signature, "1.4.0", key); })); // An older file, announced as a newer one.
    auto comment = decode64(signature);
    comment[comment.find("timestamp:") + 10] ^= 1;
    CHECK(fails([&] { check_signature("cadence update", encode64(comment), "1.3.0", key); }));
    CHECK(fails([&] { check_signature("cadence update", signature, "1.3.0", json::parse(read_file("src-tauri/tauri.windows.conf.json"))["plugins"]["updater"]["pubkey"]); }));
}

static void levels() {
    // The standard's own example: a 997 Hz tone at full level in both speakers is 0 LUFS.
    auto tone = [](float level, unsigned width) {
        std::vector<float> all;
        for (unsigned i = 0; i < RATE * 5; i++) all.insert(all.end(), width, level * std::sin(2 * PI * 997 * (float)i / RATE));
        return Samples(width, all);
    };
    auto steady = tone(.1f, 2), one = tone(.1f, 1), loud = tone(.9f, 2), faint = tone(.0001f, 2), silent = tone(0, 2);
    CHECK(std::abs(level_gain(steady) - std::pow(10.f, 6 / 20.f)) < .02f); // -20 LUFS, so 6 dB more.
    CHECK(std::abs(level_gain(one) - std::pow(10.f, 6 / 20.f)) < .02f);
    CHECK(std::abs(level_gain(loud) - std::pow(10.f, (-14 + .915f) / 20)) < .01f);
    CHECK(level_gain(faint) == 1 && level_gain(silent) == 1); // Too faint to judge.
    // One loud click keeps a quiet song from being raised until it distorts.
    auto click = tone(.02f, 2);
    click.all[RATE] = .97f;
    CHECK(level_gain(click) <= 1.001f);

    std::array<float, 2048> sound{};
    for (auto band : bands_of(sound, 48000)) CHECK(band == 0);
    for (float hertz : {60.f, 440.f, 3000.f, 12000.f}) {
        for (size_t i = 0; i < sound.size(); i++) sound[i] = .5f * std::sin(2 * PI * hertz * (float)i / 48000);
        const auto bands = bands_of(sound, 48000);
        const double at = 64 * std::log(hertz / 35) / std::log(16000 / 35.), top = (double)(std::max_element(bands.begin(), bands.end()) - bands.begin());
        CHECK(std::abs(top + .5 - at) < 2.5);
    }

    // cava's bars: each speaker in its own half, in the bar its pitch belongs to, at every sample rate and width.
    for (double rate : {44100., 48000., 192000.}) for (size_t bars : {14, 32, 40, 80}) {
        std::vector<std::complex<float>> both(cava_reach(rate));
        for (int level : cava_bands(both, bars, rate)) CHECK(level == 0);
        for (double hertz : {70., 440., 3000., 9000.}) for (bool right : {false, true}) {
            for (size_t i = 0; i < both.size(); i++) {
                const float wave = .5f * (float)std::sin(2 * std::numbers::pi * hertz * (double)i / rate);
                both[i] = right ? std::complex<float>(0, wave) : wave;
            }
            const auto levels = cava_bands(both, bars, rate);
            CHECK(levels.size() == bars * 2);
            const size_t top = std::max_element(levels.begin(), levels.end()) - levels.begin();
            CHECK(top / bars == (size_t)right);
            CHECK(levels[top] > 20 * levels[(top + bars) % (bars * 2)]);
            const double at = bars * std::log(hertz / 50) / std::log(10000 / 50.);
            if (hertz > 400) CHECK(std::abs((double)(top % bars) + .5 - at) < bars * .05 + 1);
            else CHECK(top % bars < bars * .25);
        }
    }
    std::vector<std::complex<float>> noise(8192);
    for (size_t i = 0; i < noise.size(); i++) noise[i] = {(float)(i * 7919 % 1000) / 1000 - .5f, 0};
    const auto before = std::chrono::steady_clock::now();
    for (int i = 0; i < 200; i++) CHECK(cava_bands(noise, 40, 48000).size() == 80);
    printf("cava's bars: %.0f microseconds\n", std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - before).count() / 200);
}

static void lists() {
    auto leads = [](const char *link, std::vector<std::string> to) { return list_link(link) == to; };
    CHECK(leads("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=1", {"spotify", "playlist", "37i9dQZF1DXcBWIGoYBM5M"}));
    CHECK(leads("open.spotify.com/intl-de/album/37i9dQZF1DXcBWIGoYBM5M", {"spotify", "album", "37i9dQZF1DXcBWIGoYBM5M"}));
    CHECK(leads("https://www.deezer.com/en/playlist/3155776842", {"deezer", "playlist", "3155776842"}));
    CHECK(leads("https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb", {"apple", "playlist", "pl.f4d106fed2bd41149aaacabb233eb5eb", "us"}));
    for (const char *bad : {"", "hello", "https://open.spotify.com.evil.com/playlist/37i9dQZF1DXcBWIGoYBM5M", "https://evil.com/?https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M", "https://open.spotify.com/track/37i9dQZF1DXcBWIGoYBM5M"}) CHECK(list_link(bad).empty());
    const json s = parse_spotify("<p><script id=\"__NEXT_DATA__\" type=\"a\">{\"props\":{\"pageProps\":{\"state\":{\"data\":{\"entity\":{\"name\":\"Mix\",\"trackList\":[{\"title\":\"One\",\"subtitle\":\"A,\\u00a0B\",\"duration\":61500},{\"title\":\"\"}]}}}}}}</script>");
    CHECK(s["title"] == "Mix" && s["songs"].size() == 1 && s["songs"][0] == json({{"title", "One"}, {"artist", "A, B"}, {"duration", 61}}));
    const json a = parse_apple("<meta property=\"og:title\" content=\"Rock &amp; Roll by Them on Apple Music\"><script type=\"x\" id=\"serialized-server-data\">[{\"items\":[{\"title\":\"Two\",\"artistName\":\"\",\"duration\":90000,\"contentDescriptor\":{\"kind\":\"song\",\"identifiers\":{\"storeAdamID\":\"5\"}}},{\"title\":\"Film\",\"duration\":1,\"contentDescriptor\":{\"kind\":\"video\"}}]}]</script>");
    CHECK(a["title"] == "Rock & Roll" && a["songs"].size() == 1 && a["songs"][0]["artist"] == "Them" && a["songs"][0]["duration"] == 90);
    CHECK(parse_spotify("<html>")["songs"].empty() && parse_apple("")["songs"].empty() && parse_spotify("<script id=\"__NEXT_DATA__\">{broken</script>")["songs"].empty());
    CHECK(fails([] { discord_show("12", json()); }));
}

int main() {
    setvbuf(stdout, nullptr, _IONBF, 0);
    CHECK(SUCCEEDED(CoInitializeEx(nullptr, COINIT_MULTITHREADED)));
    struct { const char *name; void (*run)(); } all[] = {{"effects", effects}, {"equalizer", equalizer}, {"scanner", scanner}, {"lyrics and Last.fm", words}, {"media", media}, {"window drag", drag}, {"system audio", system_audio}, {"moved start", moved_start}, {"bitrates", bitrates}, {"streams", streams}, {"youtube fallback", youtube_fallback}, {"updates", updates}, {"levels", levels}, {"lists", lists}};
    for (auto &t : all) {
        try { t.run(); } catch (const std::exception &e) { printf("FAILED %s: %s\n", t.name, e.what()); return 1; }
        printf("ok  %s\n", t.name);
    }
    printf("%zu tests passed\n", std::size(all));
}
