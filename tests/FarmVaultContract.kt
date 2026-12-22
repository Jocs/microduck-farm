package checks

import android.app.Activity
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.Command
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.lang.reflect.Modifier

/** Check real compiled types without starting an Android activity or using a vault. */
object FarmVaultContract {
    @JvmStatic
    fun main(args: Array<String>) {
        val plugin = Class.forName("dev.microduckfarm.app.FarmVaultPlugin", false, javaClass.classLoader)
        check(Plugin::class.java.isAssignableFrom(plugin))
        check(Modifier.isPublic(plugin.getConstructor(Activity::class.java).modifiers))
        val permissions = plugin.getAnnotation(TauriPlugin::class.java).permissions
        val local = permissions.single { it.alias == "lan" }
        check(local.strings.toList() == listOf("android.permission.ACCESS_LOCAL_NETWORK"))
        val command = plugin.declaredMethods.single { it.isAnnotationPresent(Command::class.java) }
        check(command.name == "access" && Modifier.isPublic(command.modifiers))
        check(command.parameterTypes.toList() == listOf(Invoke::class.java))
        val callback = plugin.getMethod("localResult", Invoke::class.java)
        check(callback.isAnnotationPresent(PermissionCallback::class.java))
        for (event in listOf("onPause", "onDestroy")) {
            check(plugin.getMethod(event, AppCompatActivity::class.java).declaringClass == plugin)
        }
        println("FarmVaultPlugin JVM contract passed")
    }
}
