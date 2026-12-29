{
  description = "Libregloom dev shell: node, chromium and a locked node_modules for `nix develop` and cluster test runs";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      lib = nixpkgs.lib;
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forAll = f: lib.genAttrs systems (system: f system nixpkgs.legacyPackages.${system});
    in {
      devShells = forAll (system: pkgs:
        let
          nodejs = pkgs.nodejs_22;
          # Locked dependencies, built from package-lock.json. Without install scripts: nothing here needs them.
          deps = pkgs.importNpmLock.buildNodeModules {
            package = lib.importJSON ./package.json;
            packageLock = lib.importJSON ./package-lock.json;
            inherit nodejs;
            derivationArgs.npmFlags = [ "--ignore-scripts" ];
          };
          # Only Firefox: chromium is the nixpkgs one above. Its version matches the locked @playwright/test.
          firefox = pkgs.playwright-driver.browsers.override { withChromium = false; withChromiumHeadlessShell = false; withWebkit = false; withFfmpeg = false; };
          fonts = pkgs.makeFontsConf { fontDirectories = [ pkgs.dejavu_fonts ]; };
        in {
          default = pkgs.mkShell {
            packages = [ nodejs pkgs.chromium pkgs.fontconfig ];
            # Pod image only (nix develop ignores passthru): chromium for Playwright, locked node_modules, fonts.
            passthru.ccJobEnv = {
              CHROMIUM_PATH = "${pkgs.chromium}/bin/chromium";
              NODE_MODULES_DIR = "${deps}/node_modules";
              FONTCONFIG_FILE = "${fonts}";
              PLAYWRIGHT_BROWSERS_PATH = "${firefox}";
              LIBREGLOOM_FIREFOX = "1";
            };
            shellHook = ''
              export PLAYWRIGHT_BROWSERS_PATH="${firefox}"
              export CHROMIUM_PATH="${pkgs.chromium}/bin/chromium"
            '';
          };
        });
    };
}
