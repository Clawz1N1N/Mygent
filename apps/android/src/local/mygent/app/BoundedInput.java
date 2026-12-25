package local.mygent.app;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

/** Limit untrusted streams without relying on API 33 InputStream.readNBytes. */
final class BoundedInput {
    private BoundedInput() {}

    static byte[] read(InputStream in, int limit) throws IOException {
        if (limit < 0) throw new IllegalArgumentException();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        while (out.size() < limit) {
            int n = in.read(buffer, 0, Math.min(buffer.length, limit - out.size()));
            if (n < 0) return out.toByteArray();
            if (n == 0) throw new IOException("Stream stalled");
            out.write(buffer, 0, n);
        }
        if (in.read() != -1) throw new IOException("Stream exceeds limit");
        return out.toByteArray();
    }
}
