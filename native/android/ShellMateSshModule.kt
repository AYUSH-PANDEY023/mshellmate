package com.ayushpandey.shellmate.ssh

import android.util.Base64
import android.view.WindowManager
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.jcraft.jsch.*
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest
import java.util.Properties
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class ShellMateSshModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "ShellMateSsh"

    private val sessions = ConcurrentHashMap<String, Session>()
    private val jumpSessions = ConcurrentHashMap<String, Session>()
    private val shells = ConcurrentHashMap<String, ChannelShell>()
    private val shellWriters = ConcurrentHashMap<String, OutputStream>()
    private val executor = Executors.newCachedThreadPool()

    private fun emit(event: String, params: WritableMap) {
        reactContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(event, params)
    }

    private fun sha256Fingerprint(rawKey: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(rawKey)
        return "SHA256:" + Base64.encodeToString(digest, Base64.NO_WRAP or Base64.NO_PADDING)
    }

    @ReactMethod
    fun setFlagSecure(enabled: Boolean, promise: Promise) {
        val activity = currentActivity
        if (activity == null) {
            promise.resolve(false)
            return
        }
        activity.runOnUiThread {
            if (enabled) {
                activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            } else {
                activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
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
                val privOut = java.io.ByteArrayOutputStream()
                val pubOut = java.io.ByteArrayOutputStream()
                if (!passphrase.isNullOrEmpty()) {
                    kp.writePrivateKey(privOut, passphrase.toByteArray(Charsets.UTF_8))
                } else {
                    kp.writePrivateKey(privOut)
                }
                kp.writePublicKey(pubOut, comment)
                kp.dispose()

                val res = Arguments.createMap().apply {
                    putString("privateKey", privOut.toString("UTF-8"))
                    putString("publicKey", pubOut.toString("UTF-8").trim())
                }
                promise.resolve(res)
            } catch (e: Exception) {
                promise.reject("KEYGEN_ERR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun connect(sessionId: String, config: ReadableMap, promise: Promise) {
        executor.execute {
            try {
                val jsch = JSch()
                val host = config.getString("host") ?: throw IllegalArgumentException("host required")
                val port = if (config.hasKey("port")) config.getInt("port") else 22
                val username = config.getString("username") ?: throw IllegalArgumentException("username required")
                val password = if (config.hasKey("password")) config.getString("password") else null
                val privateKey = if (config.hasKey("privateKey")) config.getString("privateKey") else null
                val passphrase = if (config.hasKey("passphrase")) config.getString("passphrase") else null
                val expectedFp = if (config.hasKey("expectedFingerprint")) config.getString("expectedFingerprint") else null
                val trustUnknown = config.hasKey("trustUnknownHost") && config.getBoolean("trustUnknownHost")
                val keepAliveMs = if (config.hasKey("keepAliveMs")) config.getInt("keepAliveMs") else 15000

                if (!privateKey.isNullOrBlank()) {
                    jsch.addIdentity(
                        "key_$sessionId",
                        privateKey.toByteArray(Charsets.UTF_8),
                        null,
                        passphrase?.toByteArray(Charsets.UTF_8)
                    )
                }

                var targetHost = host
                var targetPort = port

                if (config.hasKey("jumpHost") && !config.isNull("jumpHost")) {
                    val j = config.getMap("jumpHost")!!
                    val jHost = j.getString("host")!!
                    val jPort = if (j.hasKey("port")) j.getInt("port") else 22
                    val jUser = j.getString("username")!!
                    val jPass = if (j.hasKey("password")) j.getString("password") else null
                    val jKey = if (j.hasKey("privateKey")) j.getString("privateKey") else null
                    if (!jKey.isNullOrBlank()) {
                        jsch.addIdentity("jump_$sessionId", jKey.toByteArray(Charsets.UTF_8), null, null)
                    }
                    val jumpSession = jsch.getSession(jUser, jHost, jPort).apply {
                        if (!jPass.isNullOrEmpty()) setPassword(jPass)
                        setConfig(Properties().apply { put("StrictHostKeyChecking", "no") })
                        connect(15000)
                    }
                    val assignedPort = jumpSession.setPortForwardingL(0, host, port)
                    jumpSessions[sessionId] = jumpSession
                    targetHost = "127.0.0.1"
                    targetPort = assignedPort
                }

                val session = jsch.getSession(username, targetHost, targetPort)
                if (!password.isNullOrEmpty()) session.setPassword(password)
                session.serverAliveInterval = keepAliveMs
                session.serverAliveCountMax = 3
                session.setConfig(Properties().apply {
                    put("StrictHostKeyChecking", "no")
                    put("PreferredAuthentications", "publickey,keyboard-interactive,password")
                })

                session.connect(15000)

                val hk = session.hostKey
                val actualFp = if (hk != null) sha256Fingerprint(Base64.decode(hk.key, Base64.DEFAULT)) else ""
                if (!expectedFp.isNullOrEmpty() && expectedFp != actualFp) {
                    session.disconnect()
                    jumpSessions.remove(sessionId)?.disconnect()
                    promise.reject("HOST_KEY_MISMATCH", actualFp)
                    return@execute
                }
                if (expectedFp.isNullOrEmpty() && !trustUnknown) {
                    session.disconnect()
                    jumpSessions.remove(sessionId)?.disconnect()
                    promise.reject("HOST_KEY_UNKNOWN", actualFp)
                    return@execute
                }

                // Apply local / remote port forwards if provided
                if (config.hasKey("portForwards") && !config.isNull("portForwards")) {
                    val arr = config.getArray("portForwards")!!
                    for (i in 0 until arr.size()) {
                        val rule = arr.getMap(i) ?: continue
                        val mode = rule.getString("mode") ?: "local"
                        val bindPort = rule.getInt("bindPort")
                        val destHost = rule.getString("destHost") ?: "127.0.0.1"
                        val destPort = rule.getInt("destPort")
                        if (mode == "remote") {
                            session.setPortForwardingR(bindPort, destHost, destPort)
                        } else {
                            session.setPortForwardingL(bindPort, destHost, destPort)
                        }
                    }
                }

                sessions[sessionId] = session
                val res = Arguments.createMap().apply {
                    putString("sessionId", sessionId)
                    putString("fingerprint", actualFp)
                    putString("keyType", hk?.type ?: "unknown")
                }
                promise.resolve(res)
            } catch (e: Exception) {
                jumpSessions.remove(sessionId)?.disconnect()
                promise.reject("SSH_CONNECT_ERR", e.message, e)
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

                shells[sessionId] = channel
                shellWriters[sessionId] = output

                executor.execute {
                    val buf = ByteArray(8192)
                    try {
                        while (channel.isConnected) {
                            val n = input.read(buf)
                            if (n < 0) break
                            if (n > 0) {
                                val data = String(buf, 0, n, Charsets.UTF_8)
                                val map = Arguments.createMap().apply {
                                    putString("sessionId", sessionId)
                                    putString("data", data)
                                }
                                emit("ShellMate:Data", map)
                            }
                        }
                    } catch (_: Exception) {
                    } finally {
                        val closeMap = Arguments.createMap().apply { putString("sessionId", sessionId) }
                        emit("ShellMate:Close", closeMap)
                    }
                }
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("SHELL_ERR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun write(sessionId: String, data: String) {
        executor.execute {
            try {
                shellWriters[sessionId]?.apply {
                    write(data.toByteArray(Charsets.UTF_8))
                    flush()
                }
            } catch (_: Exception) {}
        }
    }

    @ReactMethod
    fun resize(sessionId: String, cols: Int, rows: Int) {
        try {
            shells[sessionId]?.setPtySize(cols, rows, cols * 8, rows * 16)
        } catch (_: Exception) {}
    }

    @ReactMethod
    fun exec(sessionId: String, command: String, promise: Promise) {
        executor.execute {
            try {
                val session = sessions[sessionId] ?: throw IllegalStateException("Session not connected")
                val channel = session.openChannel("exec") as ChannelExec
                channel.setCommand(command)
                val stdout = channel.inputStream
                val stderr = channel.errStream
                channel.connect(10000)

                val outStr = stdout.bufferedReader().use { it.readText() }
                val errStr = stderr.bufferedReader().use { it.readText() }
                val exitCode = channel.exitStatus
                channel.disconnect()

                val res = Arguments.createMap().apply {
                    putString("stdout", outStr)
                    putString("stderr", errStr)
                    putInt("exitCode", exitCode)
                }
                promise.resolve(res)
            } catch (e: Exception) {
                promise.reject("EXEC_ERR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun disconnect(sessionId: String, promise: Promise) {
        executor.execute {
            try {
                shellWriters.remove(sessionId)?.close()
                shells.remove(sessionId)?.disconnect()
                sessions.remove(sessionId)?.disconnect()
                jumpSessions.remove(sessionId)?.disconnect()
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("DISCONNECT_ERR", e.message, e)
            }
        }
    }
}
