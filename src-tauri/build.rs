fn main() {
    if matches!(
        std::env::var("CARGO_CFG_TARGET_OS").as_deref(),
        Ok("ios" | "macos")
    ) {
        println!("cargo:rerun-if-changed=src/discovery.m");
        cc::Build::new()
            .file("src/discovery.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("farm_discovery");
    }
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
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") {
        println!("cargo:rerun-if-changed=src/ios.m");
        cc::Build::new()
            .file("src/ios.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("farm_ios");
        println!("cargo:rustc-link-lib=framework=LocalAuthentication");
    }
    tauri_build::build()
}
