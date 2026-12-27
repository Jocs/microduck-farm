package dev.microduckfarm.app

import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.Command
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val LOCAL = "android.permission.ACCESS_LOCAL_NETWORK"
private const val SERVICE = "dev.microduckfarm.app.v1"

@TauriPlugin(permissions = [Permission(alias = "lan", strings = [LOCAL])])
class FarmVaultPlugin(private val host: Activity) : Plugin(host) {
    private val prefs = host.getSharedPreferences(SERVICE, Context.MODE_PRIVATE)
    private var multicast: WifiManager.MulticastLock? = null

    @Synchronized
    private fun secret(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").also { it.load(null) }
        (ks.getKey(SERVICE, null) as? SecretKey)?.let { return it }
        val options = KeyGenParameterSpec.Builder(
            SERVICE, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).setRandomizedEncryptionRequired(true).build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            .apply { init(options) }.generateKey()
    }

    private fun encode(slot: String, value: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, secret())
        c.updateAAD(slot.toByteArray())
        require(c.iv.size == 12)
        return Base64.encodeToString(c.iv + c.doFinal(value.toByteArray()), Base64.NO_WRAP)
    }

    private fun decode(slot: String, encoded: String): String {
        val b = Base64.decode(encoded, Base64.NO_WRAP)
        require(b.size >= 28)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, secret(), GCMParameterSpec(128, b, 0, 12))
        c.updateAAD(slot.toByteArray())
        return String(c.doFinal(b, 12, b.size - 12), Charsets.UTF_8)
    }

    private fun export(name: String, data: String) {
        require(name.matches(Regex("MicroDuck-[A-Fa-f0-9]{6}-[0-9]+\\.json")) && data.length <= 1048576)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = host.contentResolver
            val fields = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, "application/json")
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val uri = checkNotNull(resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, fields))
            try {
                checkNotNull(resolver.openOutputStream(uri)).use { it.write(data.toByteArray()) }
                fields.clear()
                fields.put(MediaStore.MediaColumns.IS_PENDING, 0)
                check(resolver.update(uri, fields, null, null) == 1)
            } catch (error: Exception) {
                resolver.delete(uri, null, null)
                throw error
            }
        } else {
            val dir = checkNotNull(host.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS))
            val file = File(dir, name)
            check(file.createNewFile())
            file.writeText(data)
        }
    }

    private fun allowed(): Boolean = Build.VERSION.SDK_INT < 37 || host.applicationInfo.targetSdkVersion < 37 ||
        host.checkSelfPermission(LOCAL) == PackageManager.PERMISSION_GRANTED

    @PermissionCallback
    fun localResult(invoke: Invoke) {
        if (allowed()) invoke.resolve(JSObject())
        else invoke.reject("Local network access denied")
    }

    @Synchronized
    private fun stopDiscovery() {
        multicast?.let { if (it.isHeld) it.release() }
        multicast = null
    }

    override fun onPause(activity: AppCompatActivity) { stopDiscovery() }
    override fun onDestroy(activity: AppCompatActivity) { stopDiscovery() }

    @Command
    @Synchronized
    fun access(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            require(args.getString("service") == SERVICE)
            val slot = args.getString("key")
            val op = args.getString("op")
            val value = args.getString("value", null)
            val reply = JSObject()
            if (op in setOf("save", "read", "erase")) {
                require(slot.matches(Regex("((sandbox|bridge)-[0-9a-f]{32}|host-[0-9.]{7,15})")))
            }
            when (op) {
                "read" -> prefs.getString(slot, null)?.let { reply.put("value", decode(slot, it)) }
                "save" -> {
                    require(value != null && value.length < 8192)
                    check(prefs.edit().putString(slot, encode(slot, value)).commit())
                }
                "erase" -> check(prefs.edit().remove(slot).commit())
                "docs" -> {
                    require(slot.matches(Regex("""https://microduckfarm[.]dev/docs(#(gamepad|controls|privacy))?""")))
                    host.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(slot)))
                }
                "settings" -> host.startActivity(Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + host.packageName)
                ))
                "export" -> export(slot, requireNotNull(value))
                "network" -> if (!allowed()) {
                    requestPermissionForAlias("lan", invoke, "localResult")
                    return
                }
                "check" -> require(allowed())
                "scan" -> {
                    require(allowed())
                    stopDiscovery()
                    val wifi = host.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
                    multicast = wifi.createMulticastLock("Farm discovery").apply {
                        setReferenceCounted(false)
                        acquire()
                    }
                }
                "stopScan" -> stopDiscovery()
                else -> throw IllegalArgumentException()
            }
            invoke.resolve(reply)
        } catch (_: Exception) {
            invoke.reject("Operation unavailable. Check permissions and unlock the device.")
        }
    }
}
