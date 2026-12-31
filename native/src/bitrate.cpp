// Plays a song at the bitrate the listener picked: it goes through Opus, at that bitrate, as it plays.
#include "audio.h"
#include "miniaudio.h"
#include <opus.h>
#include <algorithm>

static std::atomic<int> kbps{364};
void audio_quality(int wanted) { kbps = std::clamp(wanted, 64, 364); }

namespace {
struct Reencoded : Source {
    static constexpr unsigned PIECE = 960; // 20 ms
    std::unique_ptr<Source> song;
    std::unique_ptr<OpusEncoder, void (*)(OpusEncoder *)> encoder{nullptr, opus_encoder_destroy};
    std::unique_ptr<OpusDecoder, void (*)(OpusDecoder *)> decoder{nullptr, opus_decoder_destroy};
    ma_data_converter converter;
    std::vector<float> input, piece = std::vector<float>(PIECE * 2);
    size_t waiting = 0, used = 0, from = 0, to = 0;
    /// Frames of the song that went in and have not come out yet, and how many come out before its first.
    size_t owed = 0, early = 0;
    bool over = false;
    int set = 0;
    size_t *spent;

    Reencoded(std::unique_ptr<Source> inner, size_t *bytes) : song(std::move(inner)), spent(bytes) {
        channels = 2;
        rate = 48000;
        int error = 0;
        encoder.reset(opus_encoder_create(rate, 2, OPUS_APPLICATION_AUDIO, &error));
        if (!error) decoder.reset(opus_decoder_create(rate, 2, &error));
        if (error) throw Fail("The bitrate could not be set");
        // Constant, so a quiet part is not given less than what was asked for.
        opus_encoder_ctl(encoder.get(), OPUS_SET_VBR(0));
        opus_encoder_ctl(encoder.get(), OPUS_SET_SIGNAL(OPUS_SIGNAL_MUSIC));
        opus_encoder_ctl(encoder.get(), OPUS_SET_COMPLEXITY(10));
        auto config = ma_data_converter_config_init(ma_format_f32, ma_format_f32, song->channels, 2, song->rate, rate);
        if (ma_data_converter_init(&config, nullptr, &converter) != MA_SUCCESS) throw Fail("The bitrate could not be set");
        input.resize(1024 * song->channels);
        clear();
    }
    ~Reencoded() override { ma_data_converter_uninit(&converter, nullptr); }
    void clear() {
        opus_int32 delay = 0;
        opus_encoder_ctl(encoder.get(), OPUS_RESET_STATE);
        opus_decoder_ctl(decoder.get(), OPUS_RESET_STATE);
        opus_encoder_ctl(encoder.get(), OPUS_GET_LOOKAHEAD(&delay));
        ma_data_converter_reset(&converter);
        waiting = used = from = to = owed = 0;
        early = delay;
        over = false;
    }
    bool more() {
        size_t have = 0;
        while (have < PIECE && !over) {
            if (used == waiting) {
                waiting = song->read(input.data(), 1024);
                used = 0;
                over = waiting == 0;
            }
            if (over) break;
            ma_uint64 in = waiting - used, made = PIECE - have;
            ma_data_converter_process_pcm_frames(&converter, input.data() + used * song->channels, &in, piece.data() + have * 2, &made);
            used += (size_t)in;
            have += (size_t)made;
        }
        owed += have;
        if (!owed) return false;
        std::fill(piece.begin() + have * 2, piece.end(), 0.f);
        if (const int want = kbps; want != set) opus_encoder_ctl(encoder.get(), OPUS_SET_BITRATE((set = want) * 1000));
        unsigned char packet[1275];
        const int size = opus_encode_float(encoder.get(), piece.data(), PIECE, packet, sizeof packet);
        if (size < 0 || opus_decode_float(decoder.get(), packet, size, piece.data(), PIECE, 0) != (int)PIECE) return false;
        if (spent) *spent += size;
        from = std::min<size_t>(early, PIECE);
        early -= from;
        to = from + std::min(owed, PIECE - from);
        owed -= to - from;
        return true;
    }
    size_t read(float *out, size_t frames) override {
        size_t done = 0;
        while (done < frames) {
            if (from == to && !more()) break;
            const size_t n = std::min(frames - done, to - from);
            std::copy_n(piece.data() + from * 2, n * 2, out + done * 2);
            from += n;
            done += n;
        }
        return done;
    }
    void seek(double seconds) override {
        song->seek(seconds);
        clear();
    }
    double length() override { return song->length(); }
};
}

std::unique_ptr<Source> with_bitrate(std::unique_ptr<Source> song, size_t *bytes) { return std::make_unique<Reencoded>(std::move(song), bytes); }
