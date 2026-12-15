package local.mygent.app;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HexFormat;

public final class ModelFileTest {
    private static void rejected(byte[] data, String digest, int size) {
        try {
            ModelFile.copy(new ByteArrayInputStream(data), new ByteArrayOutputStream(), digest, size);
            throw new AssertionError("Accepted invalid GGUF");
        } catch (IOException expected) {}
    }

    public static void main(String[] args) throws Exception {
        byte[] data = new byte[262145];
        data[0] = 'G'; data[1] = 'G'; data[2] = 'U'; data[3] = 'F';
        String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
        String base = "https://huggingface.co/user/project/resolve/" + "1".repeat(40) + "/";
        String name = ModelFile.validate(base + "quant/File%2BK.gguf", hash, 4_000_000_000L);
        if (!name.equals("File+K.gguf")) throw new AssertionError(name);
        for (String invalid : new String[]{"../evil.gguf", "in%2Fdir.gguf", "model.gguf?x", "bad.txt"}) {
            try {
                ModelFile.validate(base + invalid, hash, data.length);
                throw new AssertionError(invalid);
            } catch (IllegalArgumentException expected) {}
        }
        ByteArrayOutputStream written = new ByteArrayOutputStream();
        ModelFile.copy(new ByteArrayInputStream(data), written, hash, data.length);
        if (!Arrays.equals(data, written.toByteArray())) throw new AssertionError("Incomplete copy");
        rejected(data, hash, data.length - 1);
        rejected(data, hash, data.length + 1);
        rejected(data, "0".repeat(64), data.length);
        data[0] = '<';
        rejected(data, HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data)), data.length);
        System.out.println("GGUF validation passed");
    }
}
