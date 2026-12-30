package app.cadence.desktop

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Base64
import android.util.Log
import android.webkit.WebView
import java.io.File
import java.net.URL

/** What is playing, as the page last reported it. */
data class Now(
    val title: String, val artist: String, val art: String,
    val playing: Boolean, val position: Long, val duration: Long
)

/**
 * Tells Android that Cadence is a music player: a media session and its notification, which
 * the lock screen, headphone buttons and makers' extras (such as Xiaomi's Super Island) read.
 * The sound itself still comes from the app's own player; buttons are passed back to the page.
 *
 * This file is copied into the generated Android project by src-tauri/build.rs.
 */
class MediaService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        running = this
        val now = current
        if (now == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        // Android requires the notification within seconds of starting the service.
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(ID, notification(this, now), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            } else {
                startForeground(ID, notification(this, now))
            }
        } catch (e: Exception) {
            Log.w(TAG, "could not stay in the foreground: $e")
        }
        intent?.action?.let { send(it) }
        return START_NOT_STICKY
    }

    // Swiping the app away stops the music.
    override fun onTaskRemoved(rootIntent: Intent?) {
        send("pause")
        end(this)
    }

    override fun onDestroy() {
        running = null
        super.onDestroy()
    }

    companion object {
        private const val ID = 1
        private const val CHANNEL = "playback"
        private const val TAG = "CadenceMedia"
        private val main = Handler(Looper.getMainLooper())
        @Volatile var web: WebView? = null
        private var running: MediaService? = null
        private var session: MediaSession? = null
        private var wake: PowerManager.WakeLock? = null
        private var current: Now? = null
        private var cover: Bitmap? = null
        private var coverOf = ""
        private var focus: AudioFocusRequest? = null
        private var held = false
        private var resume = false

        private fun send(action: String, value: Long = 0) {
            val view = web ?: return
            view.post { view.evaluateJavascript("window.__cadenceMedia&&window.__cadenceMedia('$action',${value / 1000.0})", null) }
        }

        /** Shows or refreshes the player; null takes it away. */
        fun show(context: Context, now: Now?) = main.post {
            val app = context.applicationContext
            if (now == null) {
                end(app)
                return@post
            }
            current = now
            val media = session ?: MediaSession(app, "Cadence").also {
                it.setCallback(object : MediaSession.Callback() {
                    override fun onPlay() = send("play")
                    override fun onPause() = send("pause")
                    override fun onStop() = send("pause")
                    override fun onSkipToNext() = send("next")
                    override fun onSkipToPrevious() = send("previous")
                    override fun onSeekTo(pos: Long) = send("seek", pos)
                })
                it.isActive = true
                session = it
            }
            if (now.art != coverOf) {
                coverOf = now.art
                cover = null
                load(app, now.art)
            }
            publish(media, now)
            if (now.playing) takeSound(app)
            stayAwake(app, now.playing)
            val service = running
            if (service == null) {
                try {
                    val intent = Intent(app, MediaService::class.java)
                    if (Build.VERSION.SDK_INT >= 26) app.startForegroundService(intent) else app.startService(intent)
                } catch (e: Exception) {
                    Log.w(TAG, "could not start: $e")
                }
            } else {
                service.getSystemService(NotificationManager::class.java).notify(ID, notification(service, now))
            }
        }

        // Android gives the sound to one app at a time. Asking for it means hearing when another
        // app (a call, a video, TikTok) wants it.
        private fun takeSound(context: Context) {
            if (held) return
            val manager = context.getSystemService(AudioManager::class.java)
            val request = focus ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build()
                )
                .setOnAudioFocusChangeListener({ change -> heard(manager, change) }, main)
                .build()
                .also { focus = it }
            held = manager.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
            resume = false
        }

        private fun heard(manager: AudioManager, change: Int) {
            Log.i(TAG, "sound focus changed: $change")
            when (change) {
                AudioManager.AUDIOFOCUS_GAIN -> {
                    held = true
                    if (resume) send("play")
                    resume = false
                }
                AudioManager.AUDIOFOCUS_LOSS, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                    held = false
                    val briefly = change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
                    // Wait a moment to see what started: music carries on alongside a game.
                    main.postDelayed({
                        val game = manager.activePlaybackConfigurations.any {
                            it.audioAttributes.usage == AudioAttributes.USAGE_GAME
                        }
                        if (!held && !game && current?.playing == true) {
                            resume = briefly
                            send("pause")
                        }
                    }, 600)
                }
                // Anything shorter, such as a notification, Android just turns the music down for.
            }
        }

        private fun publish(media: MediaSession, now: Now) {
            media.setMetadata(
                MediaMetadata.Builder()
                    .putString(MediaMetadata.METADATA_KEY_TITLE, now.title)
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, now.artist)
                    .putLong(MediaMetadata.METADATA_KEY_DURATION, now.duration)
                    .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, cover)
                    .build()
            )
            media.setPlaybackState(
                PlaybackState.Builder()
                    .setActions(
                        PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                            PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or
                            PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_STOP
                    )
                    .setState(
                        if (now.playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
                        now.position, if (now.playing) 1f else 0f
                    )
                    .build()
            )
        }

        // Covers can be a file, a web address or inline data, and are read off the main thread.
        private fun load(context: Context, art: String) {
            if (art.isEmpty()) return
            Thread {
                val picture = try {
                    when {
                        art.startsWith("data:") -> Base64.decode(art.substringAfter(','), Base64.DEFAULT)
                            .let { BitmapFactory.decodeByteArray(it, 0, it.size) }
                        art.startsWith("http") -> URL(art).openStream().use { BitmapFactory.decodeStream(it) }
                        else -> BitmapFactory.decodeFile(File(art).path)
                    }
                } catch (_: Exception) {
                    null
                }
                main.post {
                    val now = current
                    if (picture != null && now != null && now.art == art) {
                        cover = picture
                        show(context, now)
                    }
                }
            }.start()
        }

        // Keeps the processor on with the screen off, so the next song still starts.
        private fun stayAwake(context: Context, playing: Boolean) {
            val lock = wake ?: context.getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cadence:playback")
                .also { it.setReferenceCounted(false); wake = it }
            if (playing) lock.acquire(3 * 60 * 60 * 1000L) else if (lock.isHeld) lock.release()
        }

        private fun end(context: Context) {
            current = null
            stayAwake(context, false)
            focus?.let { context.getSystemService(AudioManager::class.java).abandonAudioFocusRequest(it) }
            focus = null
            held = false
            resume = false
            session?.release()
            session = null
            coverOf = ""
            cover = null
            running?.let {
                it.stopForeground(STOP_FOREGROUND_REMOVE)
                it.stopSelf()
            }
        }

        private fun notification(context: Context, now: Now): Notification {
            if (Build.VERSION.SDK_INT >= 26) {
                context.getSystemService(NotificationManager::class.java).createNotificationChannel(
                    NotificationChannel(CHANNEL, "Now playing", NotificationManager.IMPORTANCE_LOW)
                )
            }
            fun button(icon: Int, label: String, action: String, code: Int) = Notification.Action.Builder(
                android.graphics.drawable.Icon.createWithResource(context, icon), label,
                PendingIntent.getService(
                    context, code, Intent(context, MediaService::class.java).setAction(action),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
                )
            ).build()
            @Suppress("DEPRECATION")
            val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, CHANNEL) else Notification.Builder(context)
            context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
                builder.setContentIntent(PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE))
            }
            return builder
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle(now.title)
                .setContentText(now.artist)
                .setLargeIcon(cover)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(now.playing)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .addAction(button(android.R.drawable.ic_media_previous, "Previous", "previous", 1))
                .addAction(
                    if (now.playing) button(android.R.drawable.ic_media_pause, "Pause", "pause", 2)
                    else button(android.R.drawable.ic_media_play, "Play", "play", 3)
                )
                .addAction(button(android.R.drawable.ic_media_next, "Next", "next", 4))
                .setStyle(Notification.MediaStyle().setMediaSession(session?.sessionToken).setShowActionsInCompactView(0, 1, 2))
                .build()
        }
    }
}
