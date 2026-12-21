package local.mygent.app;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;

public final class UpdatePolicyTest {
    static final String SHA = "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    static final String URL = "https://github.com/Clawz1N1N/Mygent/releases/download/v0.4.1/Mygent-android-debug.apk";
    static void rejected(String url, String hash, long size) {
        try {
            UpdatePolicy.validate("v0.4.1", url, hash, size);
            throw new AssertionError();
        } catch (IllegalArgumentException expected) {}
    }
    static void copy(int size, String hash, boolean cancel, boolean success) {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            UpdatePolicy.copy(new ByteArrayInputStream(new byte[]{97,98,99}),out,size,hash,()->cancel);
            if (!success || out.size()!=3) throw new AssertionError();
        } catch (IOException failure) {
            if (success) throw new AssertionError(failure);
        }
    }
    public static void main(String[] args) {
        assert UpdatePolicy.newer("v0.10.1","0.9.2");
        assert UpdatePolicy.metadata("v0.10.1", SHA).getPath().endsWith("/releases/tags/v0.10.1");
        for(String tag: new String[]{"v0.10.1/other", "latest", "v0.1.1-rc1"}){
            try {
                UpdatePolicy.metadata(tag, SHA);
                throw new AssertionError();
            } catch (IllegalArgumentException expected) {}
        }
        assert !UpdatePolicy.newer("v0.4.0","0.4.0");
        assert !UpdatePolicy.newer("v0.3.99","0.4.0");
        UpdatePolicy.validate("v0.4.1",URL,SHA,3);
        rejected(URL.replace("github.com", "github.com.invalid"),SHA,3);
        rejected(URL.replace("v0.4.1","v0.3.0"),SHA,3);
        rejected(URL,"",3);
        rejected(URL,SHA,Long.MAX_VALUE);
        assert UpdatePolicy.assetRedirect(URI.create("https://release-assets.githubusercontent.com/github-production-release-asset/1/2?token=x"));
        assert !UpdatePolicy.assetRedirect(URI.create("http://release-assets.githubusercontent.com/github-production-release-asset/1/2"));
        assert !UpdatePolicy.assetRedirect(URI.create("https://release-assets.githubusercontent.com@example.com/github-production-release-asset/1/2"));
        copy(3,SHA,false,true);
        copy(2,SHA,false,false);
        copy(4,SHA,false,false);
        copy(3,SHA,true,false);
        copy(3,SHA.replace('b','a'),false,false);
        System.out.println("Android update policy passed");
    }
}
