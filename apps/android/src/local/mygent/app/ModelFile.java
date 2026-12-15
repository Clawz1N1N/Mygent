package local.mygent.app;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** Pure Java so both the wire format and the streaming verifier can run on a host JDK. */
final class ModelFile {
    static String validate(String url, String hash, long bytes) {
        if (url.length() > 1024 || !url.matches(
                "https://huggingface\\.co/[\\w-][\\w.+-]*/[\\w-][\\w.+-]*/resolve/[a-f0-9]{40}/"
                + "([\\w-](?:[\\w.-]|%2B)*/)*[\\w-](?:[\\w.-]|%2B)*\\.(?i:gguf)")
                || !hash.matches("[a-f0-9]{64}") || bytes < 24) {
            throw new IllegalArgumentException();
        }
        String name = url.substring(url.lastIndexOf('/') + 1).replace("%2B", "+");
        if (name.startsWith(".") || name.length() > 200) throw new IllegalArgumentException();
        return name;
    }

    static void copy(InputStream input, OutputStream pending, String hash, long bytes) throws IOException {
        MessageDigest sha;
        try {
            sha = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
        byte[] buffer = new byte[256 * 1024];
        long count = 0;
        for (int n; (n = input.read(buffer)) != -1;) {
            for (int i = 0; i < n && count + i < 4; i++) {
                if (buffer[i] != "GGUF".charAt((int) count + i)) throw new IOException("GGUF");
            }
            count += n;
            if (count > bytes) throw new IOException("size");
            sha.update(buffer, 0, n);
            pending.write(buffer, 0, n);
        }
        if (count < 24 || count != bytes) throw new IOException("size");
        StringBuilder actual = new StringBuilder();
        for (byte b : sha.digest()) actual.append(String.format("%02x", b & 255));
        if (!hash.contentEquals(actual)) throw new IOException("SHA-256");
    }
}
