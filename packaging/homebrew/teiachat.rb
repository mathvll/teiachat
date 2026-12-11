# Homebrew formula for the tap mathvll/homebrew-tap.
# Install:  brew install mathvll/tap/teiachat
# This file is a template: scripts/packaging.ts fills version + sha256 into releases/v<ver>/packaging/teiachat.rb,
# and the release workflow commits that file to the tap repo (Formula/teiachat.rb).
class Teiachat < Formula
  desc "Real-time chat for your LAN and Tailscale tailnet (WebSocket + SQLite, one binary)"
  homepage "https://github.com/mathvll/teiachat"
  version "__VERSION__"
  license :cannot_represent # Sustainable Use License 1.0 (source-available, not OSI)

  on_macos do
    on_arm do
      url "https://github.com/mathvll/teiachat/releases/download/v#{version}/teiachat-macos-arm64.tar.gz"
      sha256 "__SHA256_MACOS_ARM64__"
    end
    on_intel do
      url "https://github.com/mathvll/teiachat/releases/download/v#{version}/teiachat-macos-x64.tar.gz"
      sha256 "__SHA256_MACOS_X64__"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/mathvll/teiachat/releases/download/v#{version}/teiachat-linux-arm64.tar.gz"
      sha256 "__SHA256_LINUX_ARM64__"
    end
    on_intel do
      url "https://github.com/mathvll/teiachat/releases/download/v#{version}/teiachat-linux-x64.tar.gz"
      sha256 "__SHA256_LINUX_X64__"
    end
  end

  def install
    bin.install "teiachat"
    # Cross-compiled binary: give it an ad-hoc signature so Apple Silicon runs it.
    system "codesign", "--force", "--sign", "-", bin/"teiachat" if OS.mac?
  end

  def caveats
    <<~EOS
      Run `teiachat` in the folder where you want the chat data (it creates ./data/teiachat.db).
      On a Tailscale tailnet, people are recognized automatically.
    EOS
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/teiachat --version")
  end
end
