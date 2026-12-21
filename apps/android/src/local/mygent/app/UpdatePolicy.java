package local.mygent.app;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.function.BooleanSupplier;

final class UpdatePolicy {
    static final String ASSET = "Mygent-android-debug.apk";
    private static final String METADATA = "https://api.github.com/repos/Clawz1N1N/Mygent/releases/tags/";
    private static final String REPO = "https://github.com/Clawz1N1N/Mygent/releases/download/";
    private static final String VERSION = "(?:0|[1-9][0-9]{0,7})(?:\\.(?:0|[1-9][0-9]{0,7})){2}";

    static URI metadata(String tag, String digest) {
        if (!tag.matches("v" + VERSION) || !digest.matches("sha256:[0-9a-f]{64}")) throw new IllegalArgumentException();
        return URI.create(METADATA + tag);
    }

    static boolean newer(String tag, String installed) {
        if (!tag.matches("v" + VERSION) || !installed.matches(VERSION)) throw new IllegalArgumentException();
        String[] before = installed.split("\\."), after = tag.substring(1).split("\\.");
        for (int i = 0; i < before.length; i++) {
            int order = Integer.compare(Integer.parseInt(after[i]), Integer.parseInt(before[i]));
            if (order != 0) return order > 0;
        }
        return false;
    }

    static void validate(String tag, String url, String digest, long size) {
        if (!tag.matches("v" + VERSION) || !url.equals(REPO + tag + "/" + ASSET)
                || !digest.matches("sha256:[0-9a-f]{64}") || size <= 0 || size > 128L * 1024 * 1024) {
            throw new IllegalArgumentException();
        }
    }

    // GitHub redirects the exact release URL to a time-limited asset URL.
    static boolean assetRedirect(URI uri) {
        return "https".equals(uri.getScheme()) && "release-assets.githubusercontent.com".equals(uri.getRawAuthority())
                && uri.getRawPath().startsWith("/github-production-release-asset/") && uri.getFragment() == null;
    }

    static void copy(InputStream in, OutputStream out, long bytes, String digest, BooleanSupplier cancelled)
            throws IOException {
        MessageDigest hash;
        try {
            hash = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
        byte[] buffer = new byte[64 * 1024];
        long count = 0;
        for (int n; (n = in.read(buffer)) != -1;) {
            count += n;
            if (count > bytes || cancelled.getAsBoolean()) throw new IOException("Download interrupted");
            hash.update(buffer, 0, n);
            out.write(buffer, 0, n);
        }
        StringBuilder actual = new StringBuilder("sha256:");
        for (byte b : hash.digest()) actual.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
        if (count != bytes || !digest.contentEquals(actual)) throw new IOException("Invalid release file");
    }
}
