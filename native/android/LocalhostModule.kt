package com.ayushpandey.shellmate.ssh

import android.net.Uri
import android.system.Os
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.apache.commons.compress.archivers.tar.TarArchiveEntry
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.gzip.GzipCompressorInputStream
import java.io.*
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class LocalhostModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "ShellMateLocalhost"

    private val executor = Executors.newCachedThreadPool()
    private val localProcs = ConcurrentHashMap<String, Process>()
    private val localWriters = ConcurrentHashMap<String, OutputStream>()

    private fun emit(event: String, params: WritableMap) {
        try {
            if (reactContext.hasActiveReactInstance()) {
                reactContext
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit(event, params)
            }
        } catch (_: Throwable) {}
    }

    private fun rootfsDir(): File = File(reactContext.filesDir, "localhost/rootfs")
    private fun prootFile(): File = File(reactContext.applicationInfo.nativeLibraryDir, "libproot.so")
    private fun loaderFile(): File = File(reactContext.applicationInfo.nativeLibraryDir, "libproot_loader.so")

    private fun resolveInsideRootfs(relPath: String): File {
        val root = rootfsDir().canonicalFile
        val clean = relPath.trim().removePrefix("/")
        val target = if (clean.isEmpty()) root else File(root, clean).canonicalFile
        if (target.path != root.path && !target.path.startsWith(root.path + File.separator)) {
            throw SecurityException("Path escapes localhost rootfs")
        }
        return target
    }

    private fun buildProotProcess(command: String?): ProcessBuilder {
        val proot = prootFile()
        if (!proot.exists()) {
            throw IllegalStateException("PRoot binary missing from APK (arm64-v8a required).")
        }
        val rootfs = rootfsDir()
        if (!File(rootfs, "bin/bash").exists() && !File(rootfs, "usr/bin/bash").exists()) {
            throw IllegalStateException("Ubuntu rootfs not installed yet. Tap Install Ubuntu first.")
        }

        val tmpDir = File(reactContext.cacheDir, "proot_tmp").apply { mkdirs() }
        val args = mutableListOf(
            proot.absolutePath,
            "--link2symlink",
            "-0",
            "-r", rootfs.absolutePath,
            "-b", "/dev",
            "-b", "/proc",
            "-b", "/sys",
            "-b", "${tmpDir.absolutePath}:/tmp",
            "-w", "/root",
            "/usr/bin/env", "-i",
            "HOME=/root",
            "TERM=xterm-256color",
            "COLORTERM=truecolor",
            "COLUMNS=80",
            "LINES=24",
            "LANG=C.UTF-8",
            "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
        )
        if (command != null) {
            args.addAll(listOf("/bin/bash", "-lc", command))
        } else {
            val ptyBootstrap = """
                export TERM=xterm-256color COLORTERM=truecolor
                export PS1='\[\e[1;35m\]root@localhost\[\e[0m\]:\[\e[1;36m\]\w\[\e[0m\]\$ '
                if command -v script >/dev/null 2>&1 && script -qefc "true" /dev/null >/dev/null 2>&1; then
                  exec script -qefc "/bin/bash -il" /dev/null
                elif command -v python3 >/dev/null 2>&1 && python3 -c "import pty, os; m, s = pty.openpty(); os.close(m); os.close(s)" >/dev/null 2>&1; then
                  exec python3 -c "import pty; pty.spawn(['/bin/bash', '-il'])"
                else
                  exec /bin/bash -i
                fi
            """.trimIndent()
            args.addAll(listOf("/bin/bash", "-c", ptyBootstrap))
        }

        val pb = ProcessBuilder(args)
        val env = pb.environment()
        env["PROOT_TMP_DIR"] = tmpDir.absolutePath
        env["PROOT_NO_SECCOMP"] = "1"
        env["LD_LIBRARY_PATH"] = reactContext.applicationInfo.nativeLibraryDir
        if (loaderFile().exists()) {
            env["PROOT_LOADER"] = loaderFile().absolutePath
        }
        pb.redirectErrorStream(command == null)
        return pb
    }

    @ReactMethod
    fun getStatus(promise: Promise) {
        executor.execute {
            try {
                val rootfs = rootfsDir()
                val installed = File(rootfs, "bin/bash").exists() || File(rootfs, "usr/bin/bash").exists()
                val nodeReady = File(rootfs, "usr/bin/node").exists() || File(rootfs, "usr/local/bin/node").exists()
                val canvasReady = File(rootfs, "usr/include/cairo/cairo.h").exists()
                val map = Arguments.createMap().apply {
                    putBoolean("hasProot", prootFile().exists())
                    putBoolean("installed", installed)
                    putBoolean("nodeReady", nodeReady)
                    putBoolean("canvasReady", canvasReady)
                    putInt("runningShells", localProcs.size)
                    putString("rootfsPath", rootfs.absolutePath)
                }
                promise.resolve(map)
            } catch (e: Throwable) {
                promise.reject("LOCALHOST_STATUS_ERR", e.message ?: "Status check failed", e)
            }
        }
    }

    @ReactMethod
    fun installUbuntu(rootfsUrl: String, promise: Promise) {
        executor.execute {
            val tarFile = File(reactContext.cacheDir, "ubuntu-base-arm64.tar.gz")
            try {
                val rootfs = rootfsDir()
                rootfs.mkdirs()

                emit("ShellMate:LocalhostProgress", Arguments.createMap().apply {
                    putString("stage", "downloading")
                    putInt("percent", 5)
                    putString("message", "Downloading Ubuntu 24.04 ARM64 (~30 MB)...")
                })

                val conn = URL(rootfsUrl).openConnection() as HttpURLConnection
                conn.connectTimeout = 20000
                conn.readTimeout = 60000
                conn.instanceFollowRedirects = true
                conn.connect()
                if (conn.responseCode !in 200..299) {
                    throw IOException("Download failed: HTTP ${conn.responseCode}")
                }

                val total = conn.contentLengthLong
                var downloaded = 0L
                var lastPct = 5
                conn.inputStream.use { inp ->
                    FileOutputStream(tarFile).use { out ->
                        val buf = ByteArray(32768)
                        while (true) {
                            val n = inp.read(buf)
                            if (n <= 0) break
                            out.write(buf, 0, n)
                            downloaded += n
                            if (total > 0) {
                                val pct = 5 + ((downloaded * 55) / total).toInt()
                                if (pct >= lastPct + 3) {
                                    lastPct = pct
                                    emit("ShellMate:LocalhostProgress", Arguments.createMap().apply {
                                        putString("stage", "downloading")
                                        putInt("percent", pct)
                                        putString("message", "Downloading Ubuntu (${downloaded / 1048576} / ${total / 1048576} MB)...")
                                    })
                                }
                            }
                        }
                    }
                }

                emit("ShellMate:LocalhostProgress", Arguments.createMap().apply {
                    putString("stage", "extracting")
                    putInt("percent", 65)
                    putString("message", "Extracting Ubuntu ARM64 filesystem...")
                })

                var count = 0
                BufferedInputStream(FileInputStream(tarFile)).use { bis ->
                    GzipCompressorInputStream(bis).use { gzis ->
                        TarArchiveInputStream(gzis).use { tis ->
                            var entry: TarArchiveEntry? = tis.nextEntry
                            val buf = ByteArray(32768)
                            while (entry != null) {
                                val cleanName = entry.name.removePrefix("./").removePrefix("/")
                                if (cleanName.isNotEmpty() && !cleanName.contains("..")) {
                                    val dest = File(rootfs, cleanName)
                                    when {
                                        entry.isDirectory -> dest.mkdirs()
                                        entry.isSymbolicLink -> {
                                            dest.parentFile?.mkdirs()
                                            if (dest.exists()) dest.delete()
                                            try { Os.symlink(entry.linkName, dest.absolutePath) } catch (_: Throwable) {}
                                        }
                                        entry.isLink -> {
                                            dest.parentFile?.mkdirs()
                                            val target = File(rootfs, entry.linkName.removePrefix("./").removePrefix("/"))
                                            if (dest.exists()) dest.delete()
                                            try { Os.link(target.absolutePath, dest.absolutePath) } catch (_: Throwable) {
                                                try { Os.symlink(target.absolutePath, dest.absolutePath) } catch (_: Throwable) {}
                                            }
                                        }
                                        entry.isFile -> {
                                            dest.parentFile?.mkdirs()
                                            FileOutputStream(dest).use { fos ->
                                                while (true) {
                                                    val n = tis.read(buf)
                                                    if (n <= 0) break
                                                    fos.write(buf, 0, n)
                                                }
                                            }
                                            if ((entry.mode and 0x49) != 0) dest.setExecutable(true, false)
                                            dest.setReadable(true, false)
                                        }
                                    }
                                    count++
                                    if (count % 400 == 0) {
                                        val pct = (65 + (count / 120)).coerceAtMost(94)
                                        emit("ShellMate:LocalhostProgress", Arguments.createMap().apply {
                                            putString("stage", "extracting")
                                            putInt("percent", pct)
                                            putString("message", "Extracting Ubuntu files ($count)...")
                                        })
                                    }
                                }
                                entry = tis.nextEntry
                            }
                        }
                    }
                }

                val etcDir = File(rootfs, "etc").apply { mkdirs() }
                File(etcDir, "resolv.conf").writeText("nameserver 1.1.1.1\nnameserver 8.8.8.8\n")
                File(etcDir, "hosts").writeText("127.0.0.1 localhost\n::1 localhost\n")
                val aptConfDir = File(etcDir, "apt/apt.conf.d").apply { mkdirs() }
                File(aptConfDir, "99sandbox").writeText("APT::Sandbox::User \"root\";\n")
                val rootHome = File(rootfs, "root").apply { mkdirs() }
                File(rootHome, ".bashrc").writeText("export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\nexport HOME=/root\ncd /root\n")

                tarFile.delete()
                emit("ShellMate:LocalhostProgress", Arguments.createMap().apply {
                    putString("stage", "done")
                    putInt("percent", 100)
                    putString("message", "Ubuntu 24.04 ARM64 installed!")
                })
                promise.resolve(true)
            } catch (e: Throwable) {
                try { tarFile.delete() } catch (_: Throwable) {}
                promise.reject("LOCALHOST_INSTALL_ERR", e.message ?: "Ubuntu install failed", e)
            }
        }
    }

    // ── Local File Manager & Code Editor APIs (Direct Native I/O) ─────────────

    @ReactMethod
    fun listLocalFiles(relPath: String, promise: Promise) {
        executor.execute {
            try {
                val dir = resolveInsideRootfs(relPath)
                if (!dir.exists()) dir.mkdirs()
                val arr = Arguments.createArray()
                val children = (dir.listFiles() ?: emptyArray())
                    .sortedWith(compareBy<File> { !it.isDirectory }.thenBy { it.name.lowercase() })
                val basePrefix = if (relPath.trim().isEmpty() || relPath.trim() == "/") "" else relPath.trim().removeSuffix("/")
                for (f in children) {
                    val itemRel = "$basePrefix/${f.name}"
                    arr.pushMap(Arguments.createMap().apply {
                        putString("name", f.name)
                        putString("path", itemRel)
                        putBoolean("isDir", f.isDirectory)
                        putDouble("size", if (f.isFile) f.length().toDouble() else 0.0)
                        putDouble("mtime", f.lastModified().toDouble())
                    })
                }
                promise.resolve(arr)
            } catch (e: Throwable) {
                promise.reject("LOCAL_LIST_ERR", e.message ?: "Could not list local files", e)
            }
        }
    }

    @ReactMethod
    fun readLocalFile(relPath: String, promise: Promise) {
        executor.execute {
            try {
                val f = resolveInsideRootfs(relPath)
                if (!f.exists() || !f.isFile) throw FileNotFoundException("File not found: $relPath")
                if (f.length() > 512 * 1024) throw IOException("File exceeds 512 KB editor limit")
                promise.resolve(f.readText(Charsets.UTF_8))
            } catch (e: Throwable) {
                promise.reject("LOCAL_READ_ERR", e.message ?: "Could not read file", e)
            }
        }
    }

    @ReactMethod
    fun writeLocalFile(relPath: String, content: String, promise: Promise) {
        executor.execute {
            try {
                val f = resolveInsideRootfs(relPath)
                f.parentFile?.mkdirs()
                val tmp = File(f.parentFile, ".${f.name}.tmp.${System.currentTimeMillis()}")
                tmp.writeText(content, Charsets.UTF_8)
                if (!tmp.renameTo(f)) {
                    f.writeText(content, Charsets.UTF_8)
                    tmp.delete()
                }
                promise.resolve(true)
            } catch (e: Throwable) {
                promise.reject("LOCAL_WRITE_ERR", e.message ?: "Could not save file", e)
            }
        }
    }

    @ReactMethod
    fun mkdirLocal(relPath: String, promise: Promise) {
        executor.execute {
            try {
                val d = resolveInsideRootfs(relPath)
                d.mkdirs()
                promise.resolve(true)
            } catch (e: Throwable) {
                promise.reject("LOCAL_MKDIR_ERR", e.message ?: "Could not create folder", e)
            }
        }
    }

    @ReactMethod
    fun deleteLocalPath(relPath: String, promise: Promise) {
        executor.execute {
            try {
                val f = resolveInsideRootfs(relPath)
                if (f.canonicalPath == rootfsDir().canonicalPath) throw SecurityException("Cannot delete rootfs")
                f.deleteRecursively()
                promise.resolve(true)
            } catch (e: Throwable) {
                promise.reject("LOCAL_DEL_ERR", e.message ?: "Could not delete item", e)
            }
        }
    }

    @ReactMethod
    fun importPhoneFile(sourceUri: String, destRelDir: String, fileName: String, promise: Promise) {
        executor.execute {
            try {
                val destDir = resolveInsideRootfs(destRelDir).apply { mkdirs() }
                val destFile = File(destDir, fileName)
                val inp: InputStream = if (sourceUri.startsWith("content://")) {
                    reactContext.contentResolver.openInputStream(Uri.parse(sourceUri))
                        ?: throw IOException("Cannot open selected file")
                } else {
                    FileInputStream(File(java.net.URLDecoder.decode(sourceUri.removePrefix("file://"), "UTF-8")))
                }
                inp.use { src ->
                    FileOutputStream(destFile).use { dst -> src.copyTo(dst) }
                }
                promise.resolve(true)
            } catch (e: Throwable) {
                promise.reject("LOCAL_IMPORT_ERR", e.message ?: "Import failed", e)
            }
        }
    }

    // ── Command Execution & Interactive Shell ─────────────────────────────────

    @ReactMethod
    fun execLocal(command: String, timeoutMs: Int, promise: Promise) {
        executor.execute {
            try {
                val proc = buildProotProcess(command).start()
                val outBuf = StringBuilder()
                val errBuf = StringBuilder()
                val tOut = Thread {
                    proc.inputStream.bufferedReader().use { reader ->
                        val buffer = CharArray(4096)
                        while (true) {
                            val count = reader.read(buffer)
                            if (count < 0) break
                            outBuf.append(buffer, 0, minOf(count, 100000 - outBuf.length))
                        }
                    }
                }
                val tErr = Thread {
                    proc.errorStream.bufferedReader().forEachLine {
                        if (errBuf.length < 16000) errBuf.append(it).append('\n')
                    }
                }
                tOut.start(); tErr.start()

                val finished = proc.waitFor(timeoutMs.toLong().coerceIn(5000L, 600000L), TimeUnit.MILLISECONDS)
                if (!finished) {
                    proc.destroyForcibly()
                    promise.reject("LOCALHOST_TIMEOUT", "Local command timed out")
                    return@execute
                }
                tOut.join(1500); tErr.join(1500)
                promise.resolve(Arguments.createMap().apply {
                    putString("stdout", outBuf.toString())
                    putString("stderr", errBuf.toString())
                    putInt("exitCode", proc.exitValue())
                })
            } catch (e: Throwable) {
                promise.reject("LOCALHOST_EXEC_ERR", e.message ?: "Local exec failed", e)
            }
        }
    }

    @ReactMethod
    fun startLocalShell(sessionId: String, promise: Promise) {
        executor.execute {
            try {
                localProcs.remove(sessionId)?.destroyForcibly()
                localWriters.remove(sessionId)

                val proc = buildProotProcess(null).start()
                localProcs[sessionId] = proc
                localWriters[sessionId] = proc.outputStream

                Thread {
                    val buf = ByteArray(4096)
                    try {
                        val inp = proc.inputStream
                        while (true) {
                            val n = inp.read(buf)
                            if (n <= 0) break
                            val text = String(buf, 0, n, Charsets.UTF_8)
                            emit("ShellMate:LocalData", Arguments.createMap().apply {
                                putString("sessionId", sessionId)
                                putString("data", text)
                            })
                        }
                    } catch (_: Throwable) {
                    } finally {
                        localProcs.remove(sessionId)
                        localWriters.remove(sessionId)
                        emit("ShellMate:LocalData", Arguments.createMap().apply {
                            putString("sessionId", sessionId)
                            putString("data", "\r\n\u001B[33m[Localhost shell exited — tap Restart to reconnect]\u001B[0m\r\n")
                        })
                        emit("ShellMate:LocalClose", Arguments.createMap().apply {
                            putString("sessionId", sessionId)
                        })
                    }
                }.start()
                promise.resolve(true)
            } catch (e: Throwable) {
                promise.reject("LOCALHOST_SHELL_ERR", e.message ?: "Failed to start local shell", e)
            }
        }
    }

    @ReactMethod
    fun writeLocalShell(sessionId: String, data: String) {
        executor.execute {
            try {
                val w = localWriters[sessionId] ?: return@execute
                w.write(data.toByteArray(Charsets.UTF_8))
                w.flush()
            } catch (_: Throwable) {}
        }
    }

    @ReactMethod
    fun stopLocalShell(sessionId: String, promise: Promise) {
        executor.execute {
            try {
                localWriters.remove(sessionId)?.close()
                localProcs.remove(sessionId)?.destroyForcibly()
                promise.resolve(true)
            } catch (e: Throwable) {
                promise.reject("LOCALHOST_STOP_ERR", e.message ?: "Failed to stop local shell", e)
            }
        }
    }

    @ReactMethod
    fun resetRootfs(promise: Promise) {
        executor.execute {
            try {
                localProcs.values.forEach { try { it.destroyForcibly() } catch (_: Throwable) {} }
                localProcs.clear()
                localWriters.clear()
                rootfsDir().deleteRecursively()
                promise.resolve(true)
            } catch (e: Throwable) {
                promise.reject("LOCALHOST_RESET_ERR", e.message ?: "Reset failed", e)
            }
        }
    }
}
