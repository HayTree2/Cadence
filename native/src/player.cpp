// Reads songs from files and plays them on the default sound device.
#include "audio.h"
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <propvarutil.h>
#include <shlwapi.h>
#include <wrl/client.h>
#include <algorithm>
#include <cmath>
#include <mutex>
#include <thread>
#define STB_VORBIS_HEADER_ONLY
#include "stb_vorbis.c"
#include "miniaudio.h"

using Microsoft::WRL::ComPtr;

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

/// AAC and Apple Lossless, by the decoder in Windows.
struct BySystem : Source {
    static constexpr DWORD SOUND = (DWORD)MF_SOURCE_READER_FIRST_AUDIO_STREAM;
    ComPtr<IMFSourceReader> reader;
    std::vector<float> held;
    size_t given = 0;
    /// Sound before this moment is passed over, as a seek lands a little early.
    LONGLONG from = 0;
    bool over = false;

    explicit BySystem(const fs::path &file) {
        // Missing from the "N" editions of Windows until the Media Feature Pack is added.
        static const bool ready = LoadLibraryW(L"mfplat.dll") && LoadLibraryW(L"mfreadwrite.dll") && SUCCEEDED(MFStartup(MF_VERSION, MFSTARTUP_LITE));
        if (!ready) throw Fail("Windows needs its Media Feature Pack to play this file");
        need(MFCreateSourceReaderFromURL(file.c_str(), nullptr, &reader));
        start();
        // About half of YouTube's songs come in pieces under a header that moves their start by 36 ms.
        // Windows reads those as empty, so they are read from memory with that entry blanked out.
        if (held.empty()) {
            auto bytes = read_file(file);
            if (const auto entry = bytes.find("edts"); entry < bytes.find("moof")) bytes.replace(entry, 4, "free");
            ComPtr<IStream> memory;
            memory.Attach(SHCreateMemStream((const BYTE *)bytes.data(), (UINT)bytes.size()));
            ComPtr<IMFByteStream> stream;
            ComPtr<IMFAttributes> about;
            need(memory ? MFCreateMFByteStreamOnStream(memory.Get(), &stream) : E_OUTOFMEMORY);
            if (SUCCEEDED(stream.As(&about))) about->SetString(MF_BYTESTREAM_CONTENT_TYPE, L"audio/mp4");
            need(MFCreateSourceReaderFromByteStream(stream.Get(), nullptr, reader.ReleaseAndGetAddressOf()));
            over = false;
            start();
        }
        // Without this a song that cannot be read would count as one that has ended, and be skipped.
        if (held.empty()) throw Fail("This file could not be played");
    }
    void start() {
        reader->SetStreamSelection((DWORD)MF_SOURCE_READER_ALL_STREAMS, FALSE);
        need(reader->SetStreamSelection(SOUND, TRUE));
        ComPtr<IMFMediaType> type;
        need(MFCreateMediaType(&type));
        type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Audio);
        type->SetGUID(MF_MT_SUBTYPE, MFAudioFormat_Float);
        need(reader->SetCurrentMediaType(SOUND, nullptr, type.Get()));
        // The true rate of some AAC is only known once a piece has been decoded.
        more();
        need(reader->GetCurrentMediaType(SOUND, type.ReleaseAndGetAddressOf()));
        channels = MFGetAttributeUINT32(type.Get(), MF_MT_AUDIO_NUM_CHANNELS, 0);
        rate = MFGetAttributeUINT32(type.Get(), MF_MT_AUDIO_SAMPLES_PER_SECOND, 0);
        if (!channels || !rate) throw Fail("This file could not be played");
    }
    void more() {
        held.clear();
        given = 0;
        while (!over && held.empty()) {
            DWORD flags = 0;
            LONGLONG time = 0;
            ComPtr<IMFSample> sample;
            if (FAILED(reader->ReadSample(SOUND, 0, nullptr, &flags, &time, &sample)) || (flags & (MF_SOURCE_READERF_ENDOFSTREAM | MF_SOURCE_READERF_ERROR))) over = true;
            if (!sample) continue;
            ComPtr<IMFMediaBuffer> buffer;
            BYTE *data;
            DWORD size;
            if (FAILED(sample->ConvertToContiguousBuffer(&buffer)) || FAILED(buffer->Lock(&data, nullptr, &size))) continue;
            auto sound = reinterpret_cast<const float *>(data);
            size_t count = size / sizeof(float), skip = 0;
            if (time < from) skip = std::min(count, (size_t)((double)(from - time) * rate / 1e7) * channels);
            else from = 0;
            held.assign(sound + skip, sound + count);
            buffer->Unlock();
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
        InitPropVariantFromInt64((LONGLONG)(seconds * 1e7), &to);
        if (FAILED(reader->SetCurrentPosition(GUID_NULL, to))) throw Fail("Could not move in this song");
        from = to.hVal.QuadPart;
        over = false;
        held.clear();
        given = 0;
    }
    double length() override {
        PROPVARIANT time;
        LONGLONG units = 0;
        if (SUCCEEDED(reader->GetPresentationAttribute((DWORD)MF_SOURCE_READER_MEDIASOURCE, MF_PD_DURATION, &time))) PropVariantToInt64(time, &units);
        return units / 1e7;
    }
};

/// A song on its way to the sound device, in the device's own rate and channels.
struct Playing {
    std::unique_ptr<Source> song;
    std::shared_ptr<std::atomic<double>> clock = std::make_shared<std::atomic<double>>(0);
    ma_data_converter converter;
    std::vector<float> input;
    size_t waiting = 0, used = 0;
    bool ended = false;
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
                waiting = song->read(input.data(), 1024);
                used = 0;
                ended = waiting == 0;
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
        size_t at = self.written;
        for (ma_uint32 i = 0; i < frames; i++) self.recent[at++ % self.recent.size()].store({to[i * width], to[i * width + width - 1]}, std::memory_order_relaxed);
        self.written = at;
        const float volume = self.volume;
        for (size_t i = 0; i < (size_t)frames * width; i++) to[i] *= volume;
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
    void drop() {
        std::lock_guard held(lock);
        gone = true;
        before.reset();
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

std::unique_ptr<Source> open_song(const fs::path &file) {
    if (!fs::exists(file)) throw Fail("The file was not found: " + narrow(file));
    auto kind = lower(narrow(file.extension()));
    if (kind != ".m4a" && kind != ".mp4") {
        try { return std::make_unique<Plain>(file); } catch (const Fail &) {}
    }
    return std::make_unique<BySystem>(file);
}

/// Every action goes through here, one at a time.
json play(const std::string &action, const fs::path &file, double value, double fade) {
    static uint64_t turn = 0;
    std::lock_guard one(control);
    if (action == "stop") {
        player.drop();
        {
            std::lock_guard held(player.lock);
            player.now.reset();
        }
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
        player.drop();
        auto clear = [&] {
            std::lock_guard held(player.lock);
            player.now.reset();
        };
        // The old song plays on until the new one is ready.
        const bool blend = fade > 0 && player.now && !player.paused;
        if (!blend) clear();
        std::unique_ptr<Playing> next;
        try {
            auto song = open_song(file);
            // Only YouTube's songs. A file of the listener's own plays as it is.
            if (file.parent_path() == local() / "audio") song = with_bitrate(std::move(song));
            player.open();
            next = std::make_unique<Playing>(std::move(song), *player.device);
        } catch (const Fail &) {
            clear();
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
        player.paused = false;
    }
    if (!player.now) throw Fail("No audio loaded");
    if (player.gone || action == "seek") player.drop();
    std::lock_guard held(player.lock);
    if (action == "play") player.paused = false;
    else if (action == "pause") player.paused = true;
    else if (action == "seek") {
        if (!(value >= 0) || value > 1e9) throw Fail("Not a place in the song");
        player.now->seek(value);
    } else if (action != "load" && action != "state" && action != "volume") throw Fail("Unknown audio action");
    return {{"position", player.now->clock->load()}, {"ended", player.now->ended}, {"paused", player.paused}};
}

void even_loudness(bool on) {
    std::lock_guard one(control);
    even = on;
    if (!player.now) return;
    const float gain = gain_of(player.now->file);
    std::lock_guard held(player.lock);
    player.now->wanted = gain;
}

std::array<uint8_t, 64> spectrum() {
    std::array<float, 2048> sound;
    const auto both = player.last(sound.size());
    for (size_t i = 0; i < sound.size(); i++) sound[i] = (both[i].real() + both[i].imag()) / 2;
    return bands_of(sound, player.rate);
}

std::vector<int> cava(size_t bars) {
    const double rate = player.rate;
    return cava_bands(player.last(cava_reach(rate)), std::clamp<size_t>(bars, 1, 256), rate);
}
