// Reads songs from files and plays them on the default sound device.
#include "audio.h"
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <mmdeviceapi.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <propvarutil.h>
#include <shlwapi.h>
#include <wrl/client.h>
#include <wrl/implements.h>
#include <algorithm>
#include <cmath>
#include <mutex>
#include <thread>
#define STB_VORBIS_HEADER_ONLY
#include "stb_vorbis.c"
#include "miniaudio.h"

using Microsoft::WRL::ComPtr, Microsoft::WRL::RuntimeClass, Microsoft::WRL::RuntimeClassFlags, Microsoft::WRL::ClassicCom, Microsoft::WRL::FtmBase;

namespace {
/// MP3, FLAC, OGG and WAV.
struct Plain : Source {
    ma_decoder decoder;
    explicit Plain(const fs::path &file) {
        auto config = ma_decoder_config_init(ma_format_f32, 0, 0);
        config.seekPointCount = 512;
        if (ma_decoder_init_file_w(file.c_str(), &config, &decoder) != MA_SUCCESS) throw Fail("This file could not be played");
        channels = decoder.outputChannels;
        rate = decoder.outputSampleRate;
    }
    ~Plain() override { ma_decoder_uninit(&decoder); }
    size_t read(float *out, size_t frames) override {
        ma_uint64 got = 0;
        ma_decoder_read_pcm_frames(&decoder, out, frames, &got);
        return (size_t)got;
    }
    void seek(double seconds) override {
        if (ma_decoder_seek_to_pcm_frame(&decoder, (ma_uint64)(seconds * rate)) != MA_SUCCESS) throw Fail("Could not move in this song");
    }
    double length() override {
        ma_uint64 frames = 0;
        ma_decoder_get_length_in_pcm_frames(&decoder, &frames);
        return (double)frames / rate;
    }
};

void need(HRESULT result) {
    if (FAILED(result)) throw Fail("This file could not be played");
}

// Windows can report immediate EOF for DASH audio with an AAC priming edit.
// Only retry that layout. Keep the original file and all fragment offsets intact.
ComPtr<IMFSourceReader> dash_reader(const fs::path &file, double &priming) {
    ComPtr<IStream> input, memory;
    need(SHCreateStreamOnFileEx(file.c_str(), STGM_READ | STGM_SHARE_DENY_NONE, 0, FALSE, nullptr, &input));
    BYTE header[65536];
    ULONG bytes = 0;
    need(input->Read(header, sizeof(header), &bytes));
    auto word = [&](size_t p) { DWORD v; memcpy(&v, header + p, 4); return _byteswap_ulong(v); };
    auto box = [&](size_t parent, const char *name) -> size_t {
        const size_t end = parent ? parent + word(parent) : bytes;
        for (size_t p = parent ? parent + 8 : 0; p + 8 <= end;) {
            const auto size = word(p);
            if (size < 8 || size > end - p) break;
            if (!memcmp(header + p + 4, name, 4)) return p;
            p += size;
        }
        throw Fail("No playable audio in this file");
    };
    if (bytes < 12 || memcmp(header + 4, "ftyp", 4) ||
        (memcmp(header + 8, "dash", 4) && memcmp(header + 8, "M4A ", 4))) throw Fail("No playable audio in this file");
    const auto movie = box(0, "moov"), track = box(movie, "trak"), edit = box(track, "edts");
    box(movie, "mvex");
    const auto list = box(edit, "elst"), media = box(box(track, "mdia"), "mdhd");
    if (word(list) != 28 || word(list + 8) || word(list + 12) != 1 || word(media) < 32 ||
        header[media + 8] || !word(media + 20)) throw Fail("Unsupported audio edit");
    if (word(list + 20) > 0x7fffffff || word(list + 24) != 0x10000) throw Fail("Unsupported audio edit");
    priming = (double)word(list + 20) / word(media + 20);
    memcpy(header + edit + 4, "free", 4);
    memory.Attach(SHCreateMemStream(header, bytes));
    if (!memory) throw Fail("Could not buffer this file");
    LARGE_INTEGER zero{};
    need(memory->Seek(zero, STREAM_SEEK_END, nullptr));
    ULARGE_INTEGER rest{};
    const auto size = fs::file_size(file);
    if (size < bytes || size > 512ull * 1024 * 1024) throw Fail("Cannot buffer this DASH file");
    rest.QuadPart = size - bytes;
    ULARGE_INTEGER copied{};
    need(input->CopyTo(memory.Get(), rest, nullptr, &copied));
    if (copied.QuadPart != rest.QuadPart) throw Fail("Incomplete DASH file");
    need(memory->Seek(zero, STREAM_SEEK_SET, nullptr));
    ComPtr<IMFByteStream> stream;
    need(MFCreateMFByteStreamOnStream(memory.Get(), &stream));
    ComPtr<IMFAttributes> attributes;
    if (SUCCEEDED(stream.As(&attributes))) attributes->SetString(MF_BYTESTREAM_CONTENT_TYPE, L"audio/mp4");
    ComPtr<IMFSourceReader> reader;
    need(MFCreateSourceReaderFromByteStream(stream.Get(), nullptr, &reader));
    return reader;
}

/// AAC and Apple Lossless, by the decoder in Windows.
struct SystemDecoder : Source {
    static constexpr DWORD SOUND = (DWORD)MF_SOURCE_READER_FIRST_AUDIO_STREAM;
    ComPtr<IMFSourceReader> reader;
    std::vector<float> held;
    size_t given = 0;
    /// Sound before this moment is passed over, as a seek lands a little early.
    LONGLONG from = 0;
    bool over = false, formatted = false;
    double priming = 0;

    explicit SystemDecoder(const fs::path &file) {
        // Missing from the "N" editions of Windows until the Media Feature Pack is added.
        static const bool ready = LoadLibraryW(L"mfplat.dll") && LoadLibraryW(L"mfreadwrite.dll") && SUCCEEDED(MFStartup(MF_VERSION, MFSTARTUP_LITE));
        if (!ready) throw Fail("Windows needs its Media Feature Pack to play this file");
        need(MFCreateSourceReaderFromURL(file.c_str(), nullptr, &reader));
        configure();
        if (over && held.empty()) {
            reader = dash_reader(file, priming);
            over = false;
            from = std::llround(priming * 1e7);
            configure();
            if (held.empty()) throw Fail("No playable audio in this file");
        }
    }
    void configure() {
        reader->SetStreamSelection((DWORD)MF_SOURCE_READER_ALL_STREAMS, FALSE);
        need(reader->SetStreamSelection(SOUND, TRUE));
        ComPtr<IMFMediaType> type;
        need(MFCreateMediaType(&type));
        type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Audio);
        type->SetGUID(MF_MT_SUBTYPE, MFAudioFormat_Float);
        need(reader->SetCurrentMediaType(SOUND, nullptr, type.Get()));
        // The true rate of some AAC is only known once a piece has been decoded.
        more();
    }
    void format(bool initial) {
        ComPtr<IMFMediaType> type;
        need(reader->GetCurrentMediaType(SOUND, &type));
        const auto width = MFGetAttributeUINT32(type.Get(), MF_MT_AUDIO_NUM_CHANNELS, 0);
        const auto hz = MFGetAttributeUINT32(type.Get(), MF_MT_AUDIO_SAMPLES_PER_SECOND, 0);
        if (!width || width > 32 || !hz || hz > 768000 || (!initial && (width != channels || hz != rate)))
            throw Fail("Unsupported audio format");
        channels = width;
        rate = hz;
    }
    void more() {
        held.clear();
        given = 0;
        unsigned retries = 0, empty = 0;
        while (!over && held.empty()) {
            DWORD flags = 0;
            LONGLONG time = 0;
            ComPtr<IMFSample> sample;
            const HRESULT result = reader->ReadSample(SOUND, 0, nullptr, &flags, &time, &sample);
            if (flags & MF_SOURCE_READERF_ERROR) throw Fail("Windows stopped decoding this file");
            if (FAILED(result)) {
                if (++retries > 3) need(result);
                Sleep(2);
                continue;
            }
            over = (flags & MF_SOURCE_READERF_ENDOFSTREAM) != 0;
            if ((!formatted && sample) || (flags & MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED)) {
                format(!formatted);
                formatted = true;
            }
            if (!sample) {
                if (++empty > 1024) throw Fail("Windows returned no audio samples");
                continue;
            }
            ComPtr<IMFMediaBuffer> buffer;
            BYTE *data;
            DWORD size;
            need(sample->ConvertToContiguousBuffer(&buffer));
            need(buffer->Lock(&data, nullptr, &size));
            struct Unlock { IMFMediaBuffer *b; ~Unlock() { b->Unlock(); } } unlock{buffer.Get()};
            if (size % (sizeof(float) * channels)) throw Fail("Incomplete audio frame");
            auto sound = reinterpret_cast<const float *>(data);
            size_t count = size / sizeof(float), skip = 0;
            if (time < from) skip = std::min(count, (size_t)std::llround(((double)from - (double)time) * rate / 1e7) * channels);
            else from = 0;
            held.assign(sound + skip, sound + count);
        }
    }
    size_t read(float *out, size_t frames) override {
        size_t done = 0;
        while (done < frames) {
            if (given == held.size()) more();
            if (held.empty()) break;
            const size_t n = std::min(frames - done, (held.size() - given) / channels);
            std::copy_n(held.data() + given, n * channels, out + done * channels);
            given += n * channels;
            done += n;
        }
        return done;
    }
    void seek(double seconds) override {
        PROPVARIANT to;
        InitPropVariantFromInt64((LONGLONG)((seconds + priming) * 1e7), &to);
        if (FAILED(reader->SetCurrentPosition(GUID_NULL, to))) throw Fail("Could not move in this song");
        from = to.hVal.QuadPart;
        over = false;
        held.clear();
        given = 0;
    }
    double length() override {
        PROPVARIANT time{};
        LONGLONG units = 0;
        if (SUCCEEDED(reader->GetPresentationAttribute((DWORD)MF_SOURCE_READER_MEDIASOURCE, MF_PD_DURATION, &time))) PropVariantToInt64(time, &units);
        PropVariantClear(&time);
        return units / 1e7;
    }
};

// The worker owns all COM objects. Only the consumer moves head; the producer
// publishes completed frames through available. Seeking is serialized with reads
// by the player, and invalidates any batch still being decoded.
class BySystem final : public Source {
    std::vector<float> ring;
    size_t capacity = 0, head = 0;
    double duration = 0;
    const bool realtime;
    bool stalled = false;
    std::atomic<size_t> available{0}, change{0};
    std::atomic<bool> started{false}, eof{false}, stopping{false}, failed{false};
    std::exception_ptr error;
    std::mutex command;
    size_t generation = 0;
    double target = 0;
    std::thread worker;

    void signal() {
        ++change;
        change.notify_all();
    }
    void decode(const fs::path &file) {
        SystemDecoder source(file);
        channels = source.channels;
        rate = source.rate;
        duration = source.length();
        capacity = 2 * (size_t)rate;
        ring.resize(capacity * channels);
        size_t tail = 0, current = 0;
        while (!stopping) {
            const size_t observed = change;
            if (stopping) break;
            std::unique_lock guard(command);
            if (current != generation) {
                current = generation;
                const double seconds = target;
                guard.unlock();
                source.seek(seconds);
                tail = 0;
                continue;
            }
            const size_t space = capacity - available;
            guard.unlock();
            if (eof || !space) {
                change.wait(observed);
                continue;
            }
            const size_t want = std::min({space, capacity - tail, size_t(4096)});
            const size_t got = source.read(ring.data() + tail * channels, want);
            guard.lock();
            if (current != generation) continue;
            tail = (tail + got) % capacity;
            available += got;
            if (got < want) eof = true;
            if (!started && (available >= rate || eof)) started = true;
            guard.unlock();
            signal();
        }
    }
    void run(const fs::path &file) noexcept {
        const HRESULT com = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
        try {
            need(com);
            decode(file);
        } catch (...) {
            error = std::current_exception();
            failed = true;
            signal();
        }
        if (SUCCEEDED(com)) CoUninitialize();
    }
public:
    BySystem(const fs::path &file, bool live) : realtime(live), worker([this, file] { run(file); }) {
        for (;;) {
            const size_t observed = change;
            if (started) return;
            if (failed) {
                worker.join();
                std::rethrow_exception(error);
            }
            change.wait(observed);
        }
    }
    ~BySystem() override {
        stopping = true;
        signal();
        worker.join();
    }
    size_t read(float *out, size_t frames) override {
        stalled = false;
        size_t done = 0;
        while (done < frames) {
            const size_t observed = change;
            const bool ended = eof;
            const size_t count = available;
            if (!count) {
                if (failed) std::rethrow_exception(error);
                if (ended) break;
                // Analysis can wait. The audio callback leaves the remainder silent.
                if (realtime) { stalled = true; break; }
                change.wait(observed);
                continue;
            }
            const size_t n = std::min({frames - done, count, capacity - head});
            std::copy_n(ring.data() + head * channels, n * channels, out + done * channels);
            head = (head + n) % capacity;
            done += n;
            available -= n;
            signal();
        }
        return done;
    }
    bool buffering() const override { return stalled; }
    double length() override { return duration; }
    void seek(double seconds) override {
        std::lock_guard guard(command);
        ++generation;
        target = seconds;
        head = 0;
        available = 0;
        eof = stalled = false;
        signal();
    }
};

/// A song on its way to the sound device, in the device's own rate and channels.
struct Playing {
    std::unique_ptr<Source> song;
    std::shared_ptr<std::atomic<double>> clock = std::make_shared<std::atomic<double>>(0);
    ma_data_converter converter;
    std::vector<float> input;
    size_t waiting = 0, used = 0;
    bool ended = false, transcoding = false;
    std::exception_ptr failure;
    fs::path file;
    /// Its level, and the one it is moving to.
    float gain = 1, wanted = 1;
    /// Frames of the fade that are done, and how many it has. A song that leaves fades out.
    size_t faded = 0, fade = 0;
    bool leaving = false;
    std::vector<float> alone;

    Playing(std::unique_ptr<Source> plain, const ma_device &device) {
        song = with_equalizer(with_effects(std::move(plain), clock));
        auto config = ma_data_converter_config_init(ma_format_f32, ma_format_f32, song->channels, device.playback.channels, song->rate, device.sampleRate);
        if (ma_data_converter_init(&config, nullptr, &converter) != MA_SUCCESS) throw Fail("This file could not be played");
        input.resize(1024 * song->channels);
    }
    ~Playing() { ma_data_converter_uninit(&converter, nullptr); }
    size_t read(float *out, size_t frames, unsigned width) {
        size_t done = 0;
        while (done < frames) {
            if (used == waiting && !ended) {
                if (failure) break;
                try { waiting = song->read(input.data(), 1024); }
                catch (...) { failure = std::current_exception(); break; }
                used = 0;
                if (!waiting) { ended = !song->buffering(); break; }
            }
            if (ended) break;
            ma_uint64 in = waiting - used, made = frames - done;
            ma_data_converter_process_pcm_frames(&converter, input.data() + used * song->channels, &in, out + done * width, &made);
            used += (size_t)in;
            done += (size_t)made;
        }
        return done;
    }
    /// Adds this song to what is there. False once it has nothing more to give.
    bool add(float *out, size_t frames, unsigned width) {
        alone.resize(frames * width);
        const size_t got = read(alone.data(), frames, width);
        const auto along = [&](size_t frame) {
            const float x = fade ? std::min(1.f, (float)(faded + frame) / fade) : 1;
            return leaving ? std::cos(x * 1.5707964f) : std::sin(x * 1.5707964f);
        };
        // Within one short piece a straight line is close enough to both curves.
        const float before = fade ? along(0) : 1, after = fade ? along(frames) : 1, near_ = gain + (wanted - gain) * std::min(1.f, frames / 9600.f);
        for (size_t i = 0; i < got; i++) {
            const float x = (float)i / frames, level = std::lerp(before, after, x) * std::lerp(gain, near_, x);
            for (unsigned c = 0; c < width; c++) out[i * width + c] += alone[i * width + c] * level;
        }
        gain = near_;
        faded = std::min(faded + frames, fade);
        return got == frames && !(leaving && faded == fade);
    }
    void seek(double seconds) {
        song->seek(seconds);
        ma_data_converter_reset(&converter);
        waiting = used = 0;
        ended = false;
    }
};

struct Player {
    std::mutex lock;
    /// `before` is fading out under `now`. It is only freed outside the sound thread.
    std::unique_ptr<Playing> now, before;
    std::unique_ptr<ma_device> device;
    bool paused = false, gone = true;
    /// The last moments that were played, for the visualizer.
    std::array<std::atomic<std::complex<float>>, 65536> recent{};
    std::atomic<size_t> written{0};
    std::atomic<unsigned> rate{48000};
    std::atomic<float> volume{1};
    /// Whether there is a song here, and not in the page's own player.
    std::atomic<bool> loaded{false};

    static void sound(ma_device *device, void *out, const void *, ma_uint32 frames) {
        auto &self = *static_cast<Player *>(device->pUserData);
        const unsigned width = device->playback.channels;
        // What is not filled stays silent.
        std::lock_guard held(self.lock);
        auto to = static_cast<float *>(out);
        if (!self.paused) {
            if (self.now) self.now->add(to, frames, width);
            if (!self.gone) self.gone = !self.before->add(to, frames, width);
        }
        if (self.loaded) self.remember(to, frames, width, 1);
        const float volume = self.volume;
        for (size_t i = 0; i < (size_t)frames * width; i++) to[i] *= volume;
    }
    void remember(const float *from, size_t frames, unsigned width, float gain) {
        size_t at = written;
        for (size_t i = 0; i < frames; i++) recent[at++ % recent.size()].store({from[i * width] * gain, from[i * width + width - 1] * gain}, std::memory_order_relaxed);
        written = at;
    }
    std::vector<std::complex<float>> last(size_t frames) const {
        std::vector<std::complex<float>> out(frames);
        const size_t end = written;
        for (size_t i = 0; i < frames; i++) out[i] = recent[(end - frames + i) % recent.size()].load(std::memory_order_relaxed);
        return out;
    }
    void open() {
        if (device) return;
        auto made = std::make_unique<ma_device>();
        auto config = ma_device_config_init(ma_device_type_playback);
        config.playback.format = ma_format_f32;
        config.playback.channels = 2;
        config.periodSizeInFrames = 1024;
        config.periods = 3;
        config.dataCallback = sound;
        config.pUserData = this;
        if (ma_device_init(nullptr, &config, made.get()) != MA_SUCCESS) throw Fail("No sound device was found");
        device = std::move(made);
        rate = device->sampleRate;
        if (ma_device_start(device.get()) != MA_SUCCESS) {
            close();
            throw Fail("The sound device could not be started");
        }
    }
    void close() {
        if (device) ma_device_uninit(device.get());
        device.reset();
    }
    void drop(bool clear = false, bool onlyFinished = false) {
        // Destruction joins the decoder, so release the sound lock first.
        std::unique_ptr<Playing> old, fading;
        std::lock_guard held(lock);
        if (onlyFinished && !gone) return;
        gone = true;
        fading = std::move(before);
        if (clear) old = std::move(now), loaded = false;
    }
};
// Never destroyed: at exit the sound thread may still be inside it.
Player &player = *new Player;
/// Held for a whole action, so they happen one at a time.
std::mutex &control = *new std::mutex;
bool even = false;

/// How much louder or quieter to play this file. Measured once for each.
float gain_of(const fs::path &file) {
    static auto &known = *new std::map<fs::path, float>;
    if (!even) return 1;
    if (const auto found = known.find(file); found != known.end()) return found->second;
    float gain = 1;
    try { gain = level_gain(*open_song(file)); } catch (const Fail &) {}
    return known[file] = gain;
}
}

std::unique_ptr<Source> open_song(const fs::path &file, bool realtime) {
    if (!fs::exists(file)) throw Fail("The file was not found: " + narrow(file));
    auto kind = lower(narrow(file.extension()));
    if (kind != ".m4a" && kind != ".mp4") {
        try { return std::make_unique<Plain>(file); } catch (const Fail &) {}
    }
    return std::make_unique<BySystem>(file, realtime);
}

/// Every action goes through here, one at a time.
json play(const std::string &action, const fs::path &file, double value, double fade, bool cached) {
    static uint64_t turn = 0;
    std::lock_guard one(control);
    if (action == "stop") {
        player.drop(true);
        // The sound device is only held while it is needed. Closing and opening it takes a moment,
        // though, so it waits a little: another song often follows right away.
        std::thread([stopped = ++turn] {
            Sleep(2000);
            std::lock_guard later(control);
            if (turn == stopped) player.close();
        }).detach();
        return {{"position", 0.}, {"ended", false}, {"paused", false}};
    }
    if (action == "volume" || action == "load") player.volume = (float)std::clamp(value, 0., 1.);
    if (action == "load") {
        turn++;
        // The old song plays on until the new one is ready.
        const bool blend = fade > 0 && player.now && !player.paused;
        player.drop(!blend);
        std::unique_ptr<Playing> next;
        try {
            auto song = open_song(file, true);
            if (cached) song = with_bitrate(std::move(song));
            player.open();
            next = std::make_unique<Playing>(std::move(song), *player.device);
            next->transcoding = cached;
        } catch (const Fail &) {
            player.drop(true);
            throw;
        }
        next->file = file;
        next->gain = next->wanted = gain_of(file);
        std::lock_guard held(player.lock);
        if (blend) {
            next->fade = (size_t)(std::min(fade, 15.) * player.device->sampleRate);
            player.before = std::move(player.now);
            player.before->leaving = true;
            player.before->faded = 0;
            player.before->fade = next->fade;
            player.gone = false;
        }
        player.now = std::move(next);
        player.rate = player.device->sampleRate;
        player.loaded = true;
        player.paused = false;
    }
    if (!player.now) throw Fail("No audio loaded");
    player.drop(false, action != "seek");
    std::lock_guard held(player.lock);
    if (player.now->failure) std::rethrow_exception(player.now->failure);
    if (action == "play") player.paused = false;
    else if (action == "pause") player.paused = true;
    else if (action == "seek") {
        if (!(value >= 0) || value > 1e9) throw Fail("Not a place in the song");
        player.now->seek(value);
    } else if (action != "load" && action != "state" && action != "volume") throw Fail("Unknown audio action");
    return {{"position", player.now->clock->load()}, {"ended", player.now->ended}, {"paused", player.paused}, {"transcoding", player.now->transcoding}};
}

void even_loudness(bool on) {
    std::lock_guard one(control);
    even = on;
    if (!player.now) return;
    const float gain = gain_of(player.now->file);
    std::lock_guard held(player.lock);
    player.now->wanted = gain;
}

static std::atomic<unsigned> page_process{0};
void page_sound(unsigned process) { page_process = process; }

/// Opens the sound that the page makes, and nobody else's.
static ComPtr<IAudioClient> own_sound() {
    struct Ready : RuntimeClass<RuntimeClassFlags<ClassicCom>, FtmBase, IActivateAudioInterfaceCompletionHandler> {
        HANDLE done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
        ~Ready() { CloseHandle(done); }
        HRESULT STDMETHODCALLTYPE ActivateCompleted(IActivateAudioInterfaceAsyncOperation *) override { return SetEvent(done), S_OK; }
    };
    AUDIOCLIENT_ACTIVATION_PARAMS wanted{};
    wanted.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    wanted.ProcessLoopbackParams = {page_process, PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE};
    PROPVARIANT about{};
    about.vt = VT_BLOB;
    about.blob = {sizeof wanted, (BYTE *)&wanted};
    const auto ready = Microsoft::WRL::Make<Ready>();
    ComPtr<IActivateAudioInterfaceAsyncOperation> asking;
    need(ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, __uuidof(IAudioClient), &about, ready.Get(), &asking));
    WaitForSingleObject(ready->done, 5000);
    HRESULT result = E_FAIL;
    ComPtr<IUnknown> made;
    need(asking->GetActivateResult(&result, &made));
    need(result);
    ComPtr<IAudioClient> client;
    need(made.As(&client));
    WAVEFORMATEX format{WAVE_FORMAT_IEEE_FLOAT, 2, 48000, 48000 * 8, 8, 32, 0};
    need(client->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, 2000000, 0, &format, nullptr));
    return client;
}

/// A song in the page's own player (YouTube's, when a song cannot be downloaded) never comes through here. While
/// the visualizer asks and no song is loaded, it is shown what the page plays. Nothing of that is kept.
static void listen() {
    static std::atomic<uint64_t> asked{0};
    static std::atomic<bool> listening{false};
    asked = GetTickCount64();
    if (player.loaded || listening.exchange(true)) return;
    std::thread([] {
        const HRESULT com = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
        const auto needed = [] { return !player.loaded && GetTickCount64() - asked < 1000; };
        try {
            const auto client = own_sound();
            ComPtr<IAudioCaptureClient> capture;
            need(client->GetService(IID_PPV_ARGS(&capture)));
            need(client->Start());
            // The page's volume is already in the sound, so a soft one is brought up.
            float peak = .01f;
            auto heard = GetTickCount64();
            const std::vector<float> none(4800);
            while (needed()) {
                Sleep(8);
                BYTE *data;
                UINT32 frames;
                DWORD flags;
                while (!player.loaded && capture->GetBuffer(&data, &frames, &flags, nullptr, nullptr) == S_OK) {
                    const auto sound = (const float *)data;
                    const bool silent = flags & AUDCLNT_BUFFERFLAGS_SILENT;
                    peak = std::max(peak * std::exp(-(float)frames / 48000 / 4), .01f);
                    for (size_t i = 0; !silent && i < (size_t)frames * 2; i++) peak = std::max(peak, std::abs(sound[i]));
                    player.rate = 48000;
                    player.remember(sound, frames, 2, silent ? 0 : .7f / peak);
                    capture->ReleaseBuffer(frames);
                    heard = GetTickCount64();
                }
                // Nothing may be sent at all while nothing plays.
                if (!player.loaded && GetTickCount64() - heard > 150) player.remember(none.data(), none.size() / 2, 2, 0);
            }
            client->Stop();
        } catch (const Fail &) {
            // Windows before 2004 cannot do this: the picture stays still, as it did.
            while (needed()) Sleep(50);
        }
        if (SUCCEEDED(com)) CoUninitialize();
        listening = false;
    }).detach();
}

std::array<uint8_t, 64> spectrum() {
    listen();
    std::array<float, 2048> sound;
    const auto both = player.last(sound.size());
    for (size_t i = 0; i < sound.size(); i++) sound[i] = (both[i].real() + both[i].imag()) / 2;
    return bands_of(sound, player.rate);
}

std::vector<int> cava(size_t bars) {
    listen();
    const double rate = player.rate;
    return cava_bands(player.last(cava_reach(rate)), std::clamp<size_t>(bars, 1, 256), rate);
}
