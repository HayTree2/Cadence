package app.cadence.desktop

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.view.WindowCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

@InvokeArg
class RunArgs {
    lateinit var args: Array<String>
}

@InvokeArg
class PictureArgs {
    lateinit var name: String
    lateinit var data: String
}

@InvokeArg
class BarsArgs {
    var light: Boolean = false
}

@InvokeArg
class NowArgs {
    var active: Boolean = false
    var title: String = ""
    var artist: String = ""
    var art: String = ""
    var playing: Boolean = false
    var position: Double = 0.0
    var duration: Double = 0.0
}

/**
 * The app's Android bridge (src-tauri/src/ytdl.rs), covering two things:
 *
 *  - yt-dlp: runs the Python build bundled by youtubedl-android with the same
 *    arguments the desktop build passes to the standalone binary. The version that
 *    ships inside the library is a snapshot whose extractors resolve stream URLs
 *    WebView refuses to play, so at launch the plugin refreshes yt-dlp from its
 *    stable release in the background.
 *  - Local files: Android hands apps content:// URIs via the Storage Access
 *    Framework rather than folders on disk. Picked folders and files are mirrored
 *    into app storage, so the Rust scanner and player keep working on plain paths.
 *
 * This file is copied into the generated Android project by src-tauri/build.rs.
 */
@TauriPlugin
class YtdlPlugin(private val activity: Activity) : Plugin(activity) {
    private val lock = Any()
    private val updating = AtomicBoolean(false)
    private val musicDir = File(activity.filesDir, "music")
    private val prefs by lazy { activity.getSharedPreferences("cadence_folders", Activity.MODE_PRIVATE) }

    override fun load(webView: WebView) {
        super.load(webView)
        MediaService.web = webView
        val app = activity.application
        Thread {
            synchronized(lock) {
                updating.set(true)
                try {
                    YoutubeDL.getInstance().init(app)
                    YoutubeDL.getInstance().updateYoutubeDL(app, YoutubeDL.UpdateChannel.STABLE)
                } catch (_: Exception) {
                    // Offline or rate limited: keep using the bundled version.
                }
                try {
                    // Warm the Python runtime and unpacked libraries so the first real
                    // extraction doesn't pay the cold-start cost.
                    val warm = YoutubeDL.getInstance().execute(YoutubeDLRequest(listOf("--ignore-config", "--version")))
                    Log.i("CadenceYtdl", "warm-up --version took ${warm.elapsedTime} ms")
                } catch (_: Exception) {
                } finally {
                    updating.set(false)
                }
            }
        }.start()
    }

    // ---- System media controls ----------------------------------------------------

    @Command
    fun nowPlaying(invoke: Invoke) {
        val a = invoke.parseArgs(NowArgs::class.java)
        MediaService.show(
            activity,
            if (a.active) Now(a.title, a.artist, a.art, a.playing, (a.position * 1000).toLong(), (a.duration * 1000).toLong()) else null
        )
        invoke.resolve()
    }

    // ---- The window --------------------------------------------------------------

    @Command
    fun bars(invoke: Invoke) {
        val light = invoke.parseArgs(BarsArgs::class.java).light
        activity.runOnUiThread {
            WindowCompat.getInsetsController(activity.window, activity.window.decorView).apply {
                isAppearanceLightStatusBars = light
                isAppearanceLightNavigationBars = light
            }
            invoke.resolve()
        }
    }

    @Command
    fun toBack(invoke: Invoke) {
        activity.moveTaskToBack(true)
        invoke.resolve()
    }

    // ---- Wrapped picture ---------------------------------------------------------

    @Command
    fun savePicture(invoke: Invoke) {
        val args = invoke.parseArgs(PictureArgs::class.java)
        if (Build.VERSION.SDK_INT < 29) {
            invoke.reject("Saving pictures needs Android 10 or newer")
            return
        }
        Thread {
            try {
                val resolver = activity.contentResolver
                val entry = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, args.name)
                    put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                    put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Cadence")
                }
                val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, entry)
                    ?: throw IllegalStateException("The gallery refused the picture")
                resolver.openOutputStream(uri)?.use { it.write(Base64.decode(args.data, Base64.DEFAULT)) }
                    ?: throw IllegalStateException("The gallery refused the picture")
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Could not save the picture")
            }
        }.start()
    }

    // ---- yt-dlp ------------------------------------------------------------------

    @Command
    fun execute(invoke: Invoke) {
        val args = invoke.parseArgs(RunArgs::class.java)
        // yt-dlp is a separate process: keep it off the UI thread.
        Thread {
            try {
                val app = activity.application
                // Don't read (or run) the yt-dlp directory while launch update swaps it.
                if (updating.get()) synchronized(lock) {}
                YoutubeDL.getInstance().init(app)
                // The whole argv is passed as the request's positional list; the library
                // prepends its own --js-runtimes/--ffmpeg-location options and adds
                // --no-cache-dir unless a cache directory is given (it keeps yt-dlp's
                // downloaded player code between runs).
                val request = YoutubeDLRequest(args.args.toList())
                request.addOption("--cache-dir", File(activity.cacheDir, "yt-dlp").absolutePath)
                if (BuildConfig.DEBUG) request.addOption("-v")
                val response = YoutubeDL.getInstance().execute(request)
                Log.i("CadenceYtdl", "${args.args.firstOrNull() ?: "?"} took ${response.elapsedTime} ms (exit ${response.exitCode})")
                if (BuildConfig.DEBUG) {
                    for (line in response.err.lines()) {
                        val t = line.trim()
                        if (t.isNotEmpty() && !t.startsWith("[debug] Python")) Log.i("CadenceYtdl", "  $t")
                    }
                }
                val out = JSObject()
                out.put("out", response.out)
                invoke.resolve(out)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "yt-dlp failed")
            }
        }.start()
    }

    // ---- local library -----------------------------------------------------------

    /** Opens the system folder picker; the chosen tree is mirrored and its disk path returned. */
    @Command
    fun pickFolder(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        startActivityForResult(invoke, intent, "folderPickerResult")
    }

    @ActivityCallback
    fun folderPickerResult(invoke: Invoke, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            invoke.reject("No folder selected")
            return
        }
        Thread {
            try {
                try {
                    activity.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                } catch (_: SecurityException) {
                }
                val trees = HashSet(prefs.getStringSet("trees", emptySet()) ?: emptySet())
                trees.add(uri.toString())
                prefs.edit().putStringSet("trees", trees).apply()
                val out = JSObject()
                out.put("path", importTree(uri))
                invoke.resolve(out)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Could not read that folder")
            }
        }.start()
    }

    /** Re-copies every remembered folder so new or changed songs show up on rescan. */
    @Command
    fun syncFolders(invoke: Invoke) {
        Thread {
            try {
                val paths = JSArray()
                for (tree in prefs.getStringSet("trees", emptySet()) ?: emptySet()) {
                    try {
                        paths.put(importTree(Uri.parse(tree)))
                    } catch (_: Exception) {
                    }
                }
                val out = JSObject()
                out.put("paths", paths)
                invoke.resolve(out)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Could not refresh folders")
            }
        }.start()
    }

    /** Opens the system file picker for audio files; each picked file is mirrored and its path returned. */
    @Command
    fun pickFiles(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "audio/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        startActivityForResult(invoke, intent, "filesPickerResult")
    }

    @ActivityCallback
    fun filesPickerResult(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.reject("No files selected")
            return
        }
        val uris = ArrayList<Uri>()
        val data: Intent? = result.data
        val clip = data?.clipData
        if (clip == null) {
            val uri: Uri? = data?.data
            if (uri != null) uris.add(uri)
        } else {
            for (i in 0 until clip.itemCount) {
                val uri: Uri = clip.getItemAt(i).uri
                uris.add(uri)
            }
        }
        Thread {
            try {
                val dir = File(musicDir, "picked").apply { mkdirs() }
                val files = JSArray()
                for (uri in uris) files.put(copyPicked(uri, dir))
                val out = JSObject()
                out.put("files", files)
                invoke.resolve(out)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Could not read those files")
            }
        }.start()
    }

    private fun digest(text: String, bytes: Int = 5): String =
        MessageDigest.getInstance("SHA-1").digest(text.toByteArray()).take(bytes).joinToString("") { "%02x".format(it) }

    private fun safeName(name: String): String =
        name.replace('/', '_').trim().ifEmpty { "folder" }.take(48)

    private fun isAudio(name: String): Boolean =
        name.substringAfterLast('.', "").lowercase() in setOf("mp3", "flac", "ogg", "wav", "m4a")

    private fun displayName(uri: Uri): String = try {
        activity.contentResolver.query(uri, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        } ?: uri.lastPathSegment ?: "file"
    } catch (_: Exception) {
        uri.lastPathSegment ?: "file"
    }

    private fun declaredSize(uri: Uri): Long = try {
        activity.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1L
    } catch (_: Exception) {
        -1L
    }

    /** Copies [source] to [target] unless it is already there with the same size. */
    private fun mirrorFile(source: Uri, target: File) {
        val size = declaredSize(source)
        if (target.isFile && (size < 0 || target.length() == size)) return
        val part = File(target.parentFile, target.name + ".part")
        activity.contentResolver.openInputStream(source)?.use { input ->
            part.outputStream().use { output -> input.copyTo(output) }
        } ?: throw IllegalStateException("Cannot read " + target.name)
        if (target.exists()) target.delete()
        part.renameTo(target)
    }

    /** Copies every audio file under a SAF tree into app storage and returns the mirror folder. */
    private fun importTree(tree: Uri): String {
        val rootId = DocumentsContract.getTreeDocumentId(tree)
        val mirror = File(musicDir, safeName(displayName(DocumentsContract.buildDocumentUriUsingTree(tree, rootId))) + "-" + digest(tree.toString()))
        mirror.mkdirs()
        copyChildren(tree, rootId, mirror)
        return mirror.absolutePath
    }

    private fun copyChildren(tree: Uri, parentId: String, dir: File) {
        val resolver = activity.contentResolver
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
        )
        val entries = ArrayList<Triple<String, String, Boolean>>()
        resolver.query(children, projection, null, null, null)?.use { c ->
            while (c.moveToNext()) {
                val id = c.getString(0) ?: continue
                val name = c.getString(1) ?: continue
                entries.add(Triple(id, name, c.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR))
            }
        }
        for ((id, name, isDir) in entries) {
            if (isDir) {
                copyChildren(tree, id, File(dir, safeName(name)).apply { mkdirs() })
            } else if (isAudio(name)) {
                mirrorFile(DocumentsContract.buildDocumentUriUsingTree(tree, id), File(dir, safeName(name)))
            }
        }
    }

    private fun copyPicked(uri: Uri, dir: File): String {
        val target = File(dir, digest(uri.toString(), 3) + "-" + safeName(displayName(uri)))
        mirrorFile(uri, target)
        return target.absolutePath
    }
}
