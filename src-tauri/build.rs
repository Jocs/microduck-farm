fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/presence.m");
        cc::Build::new()
            .file("src/presence.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("farm_presence");
        println!("cargo:rustc-link-lib=framework=LocalAuthentication");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rustc-link-lib=framework=AppKit");
    }
    tauri_build::build()
}
