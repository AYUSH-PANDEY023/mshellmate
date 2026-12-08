package com.ayushpandey.shellmate.ssh

import android.util.Base64
import android.view.WindowManager
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.jcraft.jsch.*
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.security.MessageDigest
import org.json.JSONObject
import java.util.UUID
import java.util.Vector
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class ShellMateSshModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "ShellMateSsh"

    private val sessions = ConcurrentHashMap<String, Session>()
    private val jumpSessions = ConcurrentHashMap<String, Session>()
    private val shells = ConcurrentHashMap<String, ChannelShell>()
    private val shellWriters = ConcurrentHashMap<String, OutputStream>()
    private val sftpChannels = ConcurrentHashMap<String, ChannelSftp>()
    private val sftpLocks = ConcurrentHashMap<String, Any>()

    private fun errMsg(e: Throwable): String {
        val raw = e.message?.takeIf { it.isNotBlank() }
        if (e is com.jcraft.jsch.SftpException) {
            val reason = when (e.id) {
                ChannelSftp.SSH_FX_NO_SUCH_FILE -> "No such file or directory"
                ChannelSftp.SSH_FX_PERMISSION_DENIED -> "Permission denied"
                ChannelSftp.SSH_FX_FAILURE -> "Server rejected operation (check path/permissions/disk)"
                ChannelSftp.SSH_FX_NO_CONNECTION, ChannelSftp.SSH_FX_CONNECTION_LOST -> "SFTP connection lost — reconnect"
                else -> raw ?: "SFTP error code ${e.id}"
            }
            return if (raw != null && raw != reason) "$reason ($raw)" else reason
        }
        return raw ?: "${e.javaClass.simpleName}: SFTP operation failed"
    }

    private fun <T> withSftp(sessionId: String, block: (ChannelSftp) -> T): T {
        val lock = sftpLocks.computeIfAbsent(sessionId) { Any() }
        synchronized(lock) {
            val ch = getSftp(sessionId)
            try {
                return block(ch)
            } catch (e: Throwable) {
                if (e is IndexOutOfBoundsException || !ch.isConnected) {
                    try { ch.disconnect() } catch (_: Throwable) {}
                    sftpChannels.remove(sessionId)
                }
                throw e
            }
        }
    }
    private val executor = Executors.newCachedThreadPool()

    private fun emit(event: String, params: WritableMap) {
        try {
            if (reactContext.hasActiveReactInstance()) {
                reactContext
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit(event, params)
            }
        } catch (_: Throwable) {}
    }

    @ReactMethod fun addListener(eventName: String) {}
    @ReactMethod fun removeListeners(count: Int) {}

    private fun sha256Fingerprint(rawKey: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(rawKey)
        return "SHA256:" + Base64.encodeToString(digest, Base64.NO_WRAP or Base64.NO_PADDING)
    }

    private class HostVerificationException(val code: String, message: String) : Exception(message)

    private fun connectVerified(config: ReadableMap, dialHost: String, dialPort: Int, hop: String): Session {
        val expected = config.getString("expectedFingerprint")
        var failure: HostVerificationException? = null
        val jsch = JSch()
        jsch.setHostKeyRepository(object : HostKeyRepository {
            override fun check(host: String, key: ByteArray): Int {
                val fingerprint = sha256Fingerprint(key)
                if (fingerprint == expected) return HostKeyRepository.OK
                val status = if (expected == null) HostKeyRepository.NOT_INCLUDED else HostKeyRepository.CHANGED
                failure = HostVerificationException(
                    if (expected == null) "HOST_KEY_UNKNOWN" else "HOST_KEY_MISMATCH",
                    JSONObject().put("hop", hop).put("fingerprint", fingerprint)
                        .put("keyType", HostKey(host, key).type).toString()
                )
                return status
            }

            override fun add(key: HostKey, userInfo: UserInfo?) = Unit
            override fun remove(host: String?, type: String?) = Unit
            override fun remove(host: String?, type: String?, key: ByteArray?) = Unit
            override fun getKnownHostsRepositoryID(): String = "MshellMate"
            override fun getHostKey(): Array<HostKey> = emptyArray()
            override fun getHostKey(host: String?, type: String?): Array<HostKey> = emptyArray()
        })
        val privateKey = config.getString("privateKey")
        val passphrase = config.getString("passphrase")
        if (!privateKey.isNullOrBlank()) {
            jsch.addIdentity(hop, privateKey.toByteArray(Charsets.UTF_8), null, passphrase?.toByteArray(Charsets.UTF_8))
        }
        val username = config.getString("username") ?: throw IllegalArgumentException("username required")
        val session = jsch.getSession(username, dialHost, dialPort)
        config.getString("password")?.let { session.setPassword(it) }
        session.setConfig("StrictHostKeyChecking", "yes")
        session.setConfig("PreferredAuthentications", "publickey,keyboard-interactive,password")
        session.setConfig("TCPKeepAlive", "yes")
        session.serverAliveInterval = if (config.hasKey("keepAliveMs")) config.getInt("keepAliveMs") else 15000
        session.serverAliveCountMax = 12
        try {
            session.connect(15000)
            return session
        } catch (e: Exception) {
            session.disconnect()
            throw failure ?: e
        }
    }

    private class RemoteEditConflict : Exception("The remote file changed since it was opened.")

    private fun literalSftpPath(path: String): String =
        path.replace("\\", "\\\\").replace("*", "\\*").replace("?", "\\?")

    private fun textRevision(path: String, content: ByteArray): String =
        path + ":" + sha256Fingerprint(content)

    private fun readTextBytes(sftp: ChannelSftp, path: String, maxBytes: Int): ByteArray {
        val out = ByteArrayOutputStream()
        sftp.get(literalSftpPath(path)).use { input ->
            val buffer = ByteArray(8192)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                if (out.size() + count > maxBytes) throw IllegalArgumentException("File exceeds $maxBytes bytes")
                out.write(buffer, 0, count)
            }
        }
        return out.toByteArray()
    }

    private fun statIfPresent(sftp: ChannelSftp, path: String): SftpATTRS? = try {
        sftp.lstat(literalSftpPath(path))
    } catch (e: SftpException) {
        if (e.id != ChannelSftp.SSH_FX_NO_SUCH_FILE) throw e
        null
    }

    private fun getSftp(sessionId: String): ChannelSftp {
        val existing = sftpChannels[sessionId]
        if (existing != null && existing.isConnected) return existing
        val session = sessions[sessionId] ?: throw IllegalStateException("Session not connected")
        val ch = session.openChannel("sftp") as ChannelSftp
        ch.connect(10000)
        sftpChannels[sessionId] = ch
        return ch
    }

    @ReactMethod
    fun setFlagSecure(enabled: Boolean, promise: Promise) {
        val activity = currentActivity
        if (activity == null) { promise.resolve(false); return }
        activity.runOnUiThread {
            if (enabled) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            promise.resolve(true)
        }
    }

    @ReactMethod
    fun generateKeyPair(keyType: String, comment: String, passphrase: String?, promise: Promise) {
        executor.execute {
            try {
                val jsch = JSch()
                val typeConst = when (keyType.uppercase()) {
                    "RSA" -> KeyPair.RSA
                    "ECDSA" -> KeyPair.ECDSA
                    else -> KeyPair.ED25519
                }
                val keySize = if (typeConst == KeyPair.RSA) 4096 else 256
                val kp = KeyPair.genKeyPair(jsch, typeConst, keySize)
                val privOut = ByteArrayOutputStream()
                val pubOut = ByteArrayOutputStream()
                if (!passphrase.isNullOrEmpty()) kp.writePrivateKey(privOut, passphrase.toByteArray(Charsets.UTF_8))
                else kp.writePrivateKey(privOut)
                kp.writePublicKey(pubOut, comment)
                kp.dispose()
                promise.resolve(Arguments.createMap().apply {
                    putString("privateKey", privOut.toString("UTF-8"))
                    putString("publicKey", pubOut.toString("UTF-8").trim())
                })
            } catch (e: Throwable) { promise.reject("KEYGEN_ERR", e.message, e) }
        }
    }

    @ReactMethod
    fun connect(sessionId: String, config: ReadableMap, promise: Promise) {
        executor.execute {
            var jump: Session? = null
            var destination: Session? = null
            try {
                val host = config.getString("host") ?: throw IllegalArgumentException("host required")
                val port = if (config.hasKey("port")) config.getInt("port") else 22
                var targetHost = host
                var targetPort = port
                if (config.hasKey("jumpHost") && !config.isNull("jumpHost")) {
                    val j = config.getMap("jumpHost")!!
                    val jHost = j.getString("host")!!
                    val jPort = if (j.hasKey("port")) j.getInt("port") else 22
                    jump = connectVerified(j, jHost, jPort, "jump")
                    targetPort = jump.setPortForwardingL(0, host, port)
                    targetHost = "127.0.0.1"
                }
                val session = connectVerified(config, targetHost, targetPort, "destination")
                destination = session
                val hk = session.hostKey

                if (config.hasKey("portForwards") && !config.isNull("portForwards")) {
                    val arr = config.getArray("portForwards")!!
                    for (i in 0 until arr.size()) {
                        val rule = arr.getMap(i) ?: continue
                        val mode = rule.getString("mode") ?: "local"
                        val bindPort = rule.getInt("bindPort")
                        val destHost = rule.getString("destHost") ?: "127.0.0.1"
                        val destPort = rule.getInt("destPort")
                        if (mode == "remote") session.setPortForwardingR(bindPort, destHost, destPort)
                        else session.setPortForwardingL(bindPort, destHost, destPort)
                    }
                }

                sessions.put(sessionId, session)?.disconnect()
                jumpSessions.remove(sessionId)?.disconnect()
                if (jump != null) jumpSessions[sessionId] = jump
                promise.resolve(Arguments.createMap().apply {
                    putString("sessionId", sessionId)
                    putString("fingerprint", sha256Fingerprint(Base64.decode(hk.key, Base64.DEFAULT)))
                    putString("keyType", hk.type)
                })
            } catch (e: Throwable) {
                destination?.disconnect()
                jump?.disconnect()
                promise.reject((e as? HostVerificationException)?.code ?: "SSH_CONNECT_ERR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun startShell(sessionId: String, cols: Int, rows: Int, promise: Promise) {
        executor.execute {
            try {
                val session = sessions[sessionId] ?: throw IllegalStateException("Session not connected")
                val channel = session.openChannel("shell") as ChannelShell
                channel.setPty(true)
                channel.setPtyType("xterm-256color", cols, rows, cols * 8, rows * 16)
                val input: InputStream = channel.inputStream
                val output: OutputStream = channel.outputStream
                channel.connect(10000)
                shells.put(sessionId, channel)?.disconnect()
                shellWriters[sessionId] = output
                executor.execute {
                    val buf = ByteArray(8192)
                    try {
                        while (channel.isConnected) {
                            val n = input.read(buf)
                            if (n < 0) break
                            if (n > 0 && shells[sessionId] === channel) {
                                emit("ShellMate:Data", Arguments.createMap().apply {
                                    putString("sessionId", sessionId)
                                    putString("data", String(buf, 0, n, Charsets.UTF_8))
                                })
                            }
                        }
                    } catch (_: Throwable) {
                    } finally {
                        if (shells.remove(sessionId, channel)) {
                            shellWriters.remove(sessionId, output)
                            emit("ShellMate:Close", Arguments.createMap().apply { putString("sessionId", sessionId) })
                        }
                    }
                }
                promise.resolve(true)
            } catch (e: Throwable) { promise.reject("SHELL_ERR", e.message, e) }
        }
    }

    @ReactMethod
    fun write(sessionId: String, data: String) {
        executor.execute {
            try { shellWriters[sessionId]?.apply { write(data.toByteArray(Charsets.UTF_8)); flush() } } catch (_: Throwable) {}
        }
    }

    @ReactMethod
    fun resize(sessionId: String, cols: Int, rows: Int) {
        try { shells[sessionId]?.setPtySize(cols, rows, cols * 8, rows * 16) } catch (_: Throwable) {}
    }

    @ReactMethod
    private val execChannels = java.util.concurrent.ConcurrentHashMap<String, ChannelExec>()

    @ReactMethod
    fun cancelExec(execId: String, promise: Promise) {
        val ch = execChannels.remove(execId)
        try {
            ch?.disconnect()
            promise.resolve(ch != null)
        } catch (e: Throwable) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun execWithId(sessionId: String, command: String, execId: String, promise: Promise) {
        executor.execute {
            var channel: ChannelExec? = null
            try {
                val session = sessions[sessionId] ?: throw IllegalStateException("Session not connected")
                if (!session.isConnected) { try { session.connect(10000) } catch (_: Throwable) {} }
                channel = session.openChannel("exec") as ChannelExec
                execChannels[execId] = channel
                channel.setCommand(command)
                val stdout = channel.inputStream
                val stderr = channel.errStream
                channel.connect(10000)
                val outStr = stdout.bufferedReader().use { it.readText() }
                val errStr = stderr.bufferedReader().use { it.readText() }
                val exitCode = channel.exitStatus
                promise.resolve(Arguments.createMap().apply {
                    putString("stdout", outStr)
                    putString("stderr", errStr)
                    putInt("exitCode", exitCode)
                })
            } catch (e: Throwable) {
                promise.reject("EXEC_ERR", e.message, e)
            } finally {
                execChannels.remove(execId)
                try { channel?.disconnect() } catch (_: Throwable) {}
            }
        }
    }

    @ReactMethod
    fun exec(sessionId: String, command: String, promise: Promise) {
        executor.execute {
            try {
                val session = sessions[sessionId] ?: throw IllegalStateException("Session not connected")
                if (!session.isConnected) { try { session.connect(10000) } catch (_: Throwable) {} }
                val channel = session.openChannel("exec") as ChannelExec
                channel.setCommand(command)
                val stdout = channel.inputStream
                val stderr = channel.errStream
                channel.connect(10000)
                val outStr = stdout.bufferedReader().use { it.readText() }
                val errStr = stderr.bufferedReader().use { it.readText() }
                val exitCode = channel.exitStatus
                channel.disconnect()
                promise.resolve(Arguments.createMap().apply {
                    putString("stdout", outStr)
                    putString("stderr", errStr)
                    putInt("exitCode", exitCode)
                })
            } catch (e: Throwable) { promise.reject("EXEC_ERR", e.message, e) }
        }
    }

    // --- SFTP Methods (Module 2 + Editor Support) ---

    @ReactMethod
    fun sftpList(sessionId: String, remotePath: String, promise: Promise) {
        executor.execute {
            try {
                withSftp(sessionId) { sftp ->
                    val target = if (remotePath.isBlank()) sftp.home else remotePath
                    @Suppress("UNCHECKED_CAST")
                    val list = sftp.ls(target) as Vector<ChannelSftp.LsEntry>
                    val arr = Arguments.createArray()
                    for (entry in list) {
                        val name = entry.filename
                        if (name == "." || name == "..") continue
                        val attrs = entry.attrs
                        val fullPath = if (target.endsWith("/")) "$target$name" else "$target/$name"
                        arr.pushMap(Arguments.createMap().apply {
                            putString("name", name)
                            putString("path", fullPath)
                            putBoolean("isDir", attrs.isDir)
                            putDouble("size", attrs.size.toDouble())
                            putDouble("mtime", attrs.mTime.toDouble() * 1000.0)
                            putString("permissions", attrs.permissionsString ?: "")
                            putInt("permInt", attrs.permissions)
                        })
                    }
                    promise.resolve(Arguments.createMap().apply {
                        putString("cwd", target)
                        putArray("entries", arr)
                    })
                }
            } catch (e: Throwable) { promise.reject("SFTP_LIST_ERR", errMsg(e), e) }
        }
    }

    @ReactMethod
    fun sftpStat(sessionId: String, remotePath: String, promise: Promise) {
        executor.execute {
            try {
                val attrs = withSftp(sessionId) { it.stat(remotePath) }
                promise.resolve(Arguments.createMap().apply {
                    putDouble("size", attrs.size.toDouble())
                    putDouble("mtime", attrs.mTime.toDouble() * 1000.0)
                    putString("permissionsOctal", Integer.toOctalString(attrs.permissions and 0xFFF))
                })
            } catch (e: Throwable) { promise.reject("SFTP_STAT_ERR", errMsg(e), e) }
        }
    }

    @ReactMethod
    fun sftpMkdir(sessionId: String, remotePath: String, promise: Promise) {
        executor.execute {
            try { withSftp(sessionId) { it.mkdir(remotePath) }; promise.resolve(true) }
            catch (e: Throwable) { promise.reject("SFTP_MKDIR_ERR", errMsg(e), e) }
        }
    }

    @ReactMethod
    fun sftpCreateFile(sessionId: String, remotePath: String, promise: Promise) {
        executor.execute {
            try { withSftp(sessionId) { it.put(ByteArrayInputStream(ByteArray(0)), remotePath) }; promise.resolve(true) }
            catch (e: Throwable) { promise.reject("SFTP_CREATE_ERR", errMsg(e), e) }
        }
    }

    @ReactMethod
    fun sftpRename(sessionId: String, oldPath: String, newPath: String, promise: Promise) {
        executor.execute {
            try { withSftp(sessionId) { it.rename(oldPath, newPath) }; promise.resolve(true) }
            catch (e: Throwable) { promise.reject("SFTP_RENAME_ERR", errMsg(e), e) }
        }
    }

    private fun deleteRecursive(sftp: ChannelSftp, path: String, isDir: Boolean) {
        if (!isDir) { sftp.rm(path); return }
        @Suppress("UNCHECKED_CAST")
        val list = sftp.ls(path) as Vector<ChannelSftp.LsEntry>
        for (e in list) {
            if (e.filename == "." || e.filename == "..") continue
            val child = if (path.endsWith("/")) "$path${e.filename}" else "$path/${e.filename}"
            deleteRecursive(sftp, child, e.attrs.isDir)
        }
        sftp.rmdir(path)
    }

    @ReactMethod
    fun sftpDelete(sessionId: String, remotePath: String, isDir: Boolean, promise: Promise) {
        executor.execute {
            try { withSftp(sessionId) { deleteRecursive(it, remotePath, isDir) }; promise.resolve(true) }
            catch (e: Throwable) { promise.reject("SFTP_DEL_ERR", errMsg(e), e) }
        }
    }

    @ReactMethod
    fun sftpChmod(sessionId: String, remotePath: String, octalMode: String, promise: Promise) {
        executor.execute {
            try { withSftp(sessionId) { it.chmod(Integer.parseInt(octalMode, 8), remotePath) }; promise.resolve(true) }
            catch (e: Throwable) { promise.reject("SFTP_CHMOD_ERR", errMsg(e), e) }
        }
    }

    @ReactMethod
    fun sftpReadText(sessionId: String, remotePath: String, maxBytes: Int, promise: Promise) {
        executor.execute {
            try {
                withSftp(sessionId) { sftp ->
                    val path = sftp.realpath(remotePath)
                    val attrs = sftp.stat(literalSftpPath(path))
                    require(attrs.isReg) { "Only regular text files can be opened" }
                    val bytes = readTextBytes(sftp, path, maxBytes)
                    val content = Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString()
                    require(!content.contains('\u0000')) { "Binary files cannot be opened as text" }
                    promise.resolve(Arguments.createMap().apply {
                        putString("content", content)
                        putDouble("mtime", attrs.mTime.toDouble() * 1000.0)
                        putString("revision", textRevision(path, bytes))
                    })
                }
            } catch (e: Throwable) { promise.reject("SFTP_READ_ERR", errMsg(e), e) }
        }
    }

    @ReactMethod
    fun sftpWriteText(
        sessionId: String, remotePath: String, content: String, expectedRevision: String?,
        autoBackup: Boolean, promise: Promise
    ) {
        executor.execute {
            try {
                withSftp(sessionId) { sftp ->
                    val previousPath = statIfPresent(sftp, remotePath)?.let { sftp.realpath(remotePath) }
                    val path = previousPath ?: (
                        sftp.realpath(remotePath.substringBeforeLast('/', ".").ifEmpty { "/" }).trimEnd('/') +
                            "/" + remotePath.substringAfterLast('/')
                    )
                    val attrs = statIfPresent(sftp, path)
                    if (attrs == null && expectedRevision != null) throw RemoteEditConflict()
                    if (attrs != null && !attrs.isReg) throw IllegalArgumentException("Only regular files can be saved")
                    if (attrs != null && sftp.getExtension("posix-rename@openssh.com") != "1") {
                        throw IllegalStateException("This SFTP server does not support atomic file replacement")
                    }
                    val maxBytes = 2 * 1024 * 1024
                    val previous = attrs?.let { readTextBytes(sftp, path, maxBytes) }
                    val revision = previous?.let { textRevision(path, it) }
                    if (expectedRevision != null && revision != expectedRevision) throw RemoteEditConflict()
                    val bytes = content.toByteArray(Charsets.UTF_8)
                    require(bytes.size <= maxBytes) { "File exceeds $maxBytes bytes" }
                    val staging = path.substringBeforeLast('/') + "/.mshellmate-" + UUID.randomUUID()
                    val temp = "$staging/file"
                    val backup = "$staging/backup"
                    sftp.mkdir(staging)
                    try {
                        sftp.chmod(448, literalSftpPath(staging)) // 0700
                        sftp.put(ByteArrayInputStream(bytes), literalSftpPath(temp))
                        val staged = sftp.stat(literalSftpPath(temp))
                        if (attrs != null && staged.gId != attrs.gId) sftp.chgrp(attrs.gId, literalSftpPath(temp))
                        if (attrs != null && staged.uId != attrs.uId) sftp.chown(attrs.uId, literalSftpPath(temp))
                        sftp.chmod(attrs?.permissions?.and(4095) ?: 384, literalSftpPath(temp))
                        if (autoBackup && previous != null) {
                            try {
                                sftp.put(ByteArrayInputStream(previous), literalSftpPath(backup))
                                sftp.chmod(384, literalSftpPath(backup)) // 0600
                            } catch (e: Exception) {
                                throw IllegalStateException("Backup failed: ${errMsg(e)}", e)
                            }
                        }

                        val current = statIfPresent(sftp, remotePath)
                        if (previous == null) {
                            if (current != null) throw RemoteEditConflict()
                        } else {
                            if (current == null || sftp.realpath(remotePath) != path) throw RemoteEditConflict()
                            val currentAttrs = statIfPresent(sftp, path)
                            if (currentAttrs?.permissions != attrs?.permissions || currentAttrs?.uId != attrs?.uId ||
                                currentAttrs?.gId != attrs?.gId || !readTextBytes(sftp, path, maxBytes).contentEquals(previous)) {
                                throw RemoteEditConflict()
                            }
                        }
                        if (autoBackup && previous != null) {
                            try {
                                sftp.rename(literalSftpPath(backup), literalSftpPath(remotePath + ".bak"))
                            } catch (e: Exception) {
                                throw IllegalStateException("Backup failed: ${errMsg(e)}", e)
                            }
                        }
                        sftp.rename(literalSftpPath(temp), literalSftpPath(path))
                        promise.resolve(Arguments.createMap().apply {
                            putDouble("mtime", staged.mTime.toDouble() * 1000.0)
                            putString("revision", textRevision(path, bytes))
                            putBoolean("backupCreated", autoBackup && previous != null)
                        })
                    } finally {
                        runCatching { sftp.rm(literalSftpPath(temp)) }
                        runCatching { sftp.rm(literalSftpPath(backup)) }
                        runCatching { sftp.rmdir(literalSftpPath(staging)) }
                    }
                }
            } catch (e: Throwable) {
                promise.reject(if (e is RemoteEditConflict) "SFTP_EDIT_CONFLICT" else "SFTP_WRITE_ERR", errMsg(e), e)
            }
        }
    }

    private fun progressMonitor(transferId: String) = object : SftpProgressMonitor {
        var total = 0L
        var transferred = 0L
        override fun init(op: Int, src: String?, dest: String?, max: Long) { total = max }
        override fun count(count: Long): Boolean {
            transferred += count
            val pct = if (total > 0) ((transferred * 100) / total).toInt() else 0
            emit("ShellMate:SftpProgress", Arguments.createMap().apply {
                putString("transferId", transferId)
                putDouble("transferred", transferred.toDouble())
                putDouble("total", total.toDouble())
                putInt("percent", pct)
            })
            return true
        }
        override fun end() {}
    }

    @ReactMethod
    fun sftpUpload(sessionId: String, transferId: String, localPath: String, remotePath: String, resume: Boolean, promise: Promise) {
        executor.execute {
            try {
                val cleanLocal = java.net.URLDecoder.decode(localPath.removePrefix("file://"), "UTF-8")
                val mode = if (resume) ChannelSftp.RESUME else ChannelSftp.OVERWRITE
                withSftp(sessionId) { it.put(cleanLocal, remotePath, progressMonitor(transferId), mode) }
                promise.resolve(true)
            } catch (e: Throwable) { promise.reject("SFTP_UPLOAD_ERR", errMsg(e), e) }
        }
    }

    @ReactMethod
    fun sftpDownload(sessionId: String, transferId: String, remotePath: String, localPath: String, resume: Boolean, promise: Promise) {
        executor.execute {
            try {
                val cleanLocal = java.net.URLDecoder.decode(localPath.removePrefix("file://"), "UTF-8")
                File(cleanLocal).parentFile?.mkdirs()
                val mode = if (resume) ChannelSftp.RESUME else ChannelSftp.OVERWRITE
                withSftp(sessionId) { it.get(remotePath, cleanLocal, progressMonitor(transferId), mode) }
                promise.resolve(true)
            } catch (e: Throwable) { promise.reject("SFTP_DL_ERR", errMsg(e), e) }
        }
    }

    @ReactMethod
    fun disconnect(sessionId: String, promise: Promise) {
        executor.execute {
            try {
                sftpChannels.remove(sessionId)?.disconnect()
                shellWriters.remove(sessionId)?.close()
                shells.remove(sessionId)?.disconnect()
                sessions.remove(sessionId)?.disconnect()
                jumpSessions.remove(sessionId)?.disconnect()
                promise.resolve(true)
            } catch (e: Throwable) { promise.reject("DISCONNECT_ERR", e.message, e) }
        }
    }
    @ReactMethod
    fun startKeepAlive(label: String) {
        try {
            val i = android.content.Intent(reactContext, SshKeepAliveService::class.java)
            i.putExtra("label", label)
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                reactContext.startForegroundService(i)
            } else {
                reactContext.startService(i)
            }
        } catch (_: Throwable) {}
    }

    @ReactMethod
    fun stopKeepAlive() {
        try {
            reactContext.stopService(android.content.Intent(reactContext, SshKeepAliveService::class.java))
        } catch (_: Throwable) {}
    }

    @ReactMethod
    fun encryptAesGcm(plaintext: String, passphrase: String, promise: Promise) {
        executor.execute {
            try {
                val salt = ByteArray(16).also { java.security.SecureRandom().nextBytes(it) }
                val iv = ByteArray(12).also { java.security.SecureRandom().nextBytes(it) }
                val spec = javax.crypto.spec.PBEKeySpec(passphrase.toCharArray(), salt, 100000, 256)
                val keyBytes = javax.crypto.SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
                val key = javax.crypto.spec.SecretKeySpec(keyBytes, "AES")
                val cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(javax.crypto.Cipher.ENCRYPT_MODE, key, javax.crypto.spec.GCMParameterSpec(128, iv))
                val ct = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
                val out = "AESGCM_V2:" +
                    android.util.Base64.encodeToString(salt, android.util.Base64.NO_WRAP) + ":" +
                    android.util.Base64.encodeToString(iv, android.util.Base64.NO_WRAP) + ":" +
                    android.util.Base64.encodeToString(ct, android.util.Base64.NO_WRAP)
                promise.resolve(out)
            } catch (e: Throwable) {
                promise.reject("ENC_ERR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun decryptAesGcm(payload: String, passphrase: String, promise: Promise) {
        executor.execute {
            try {
                val parts = payload.trim().split(":")
                if (parts.size != 4 || parts[0] != "AESGCM_V2") {
                    throw IllegalArgumentException("Invalid AES-GCM backup format")
                }
                val salt = android.util.Base64.decode(parts[1], android.util.Base64.NO_WRAP)
                val iv = android.util.Base64.decode(parts[2], android.util.Base64.NO_WRAP)
                val ct = android.util.Base64.decode(parts[3], android.util.Base64.NO_WRAP)
                val spec = javax.crypto.spec.PBEKeySpec(passphrase.toCharArray(), salt, 100000, 256)
                val keyBytes = javax.crypto.SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
                val key = javax.crypto.spec.SecretKeySpec(keyBytes, "AES")
                val cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(javax.crypto.Cipher.DECRYPT_MODE, key, javax.crypto.spec.GCMParameterSpec(128, iv))
                val pt = cipher.doFinal(ct)
                promise.resolve(String(pt, Charsets.UTF_8))
            } catch (e: Throwable) {
                promise.reject("DEC_ERR", "Wrong passphrase or corrupted backup", e)
            }
        }
    }
}
