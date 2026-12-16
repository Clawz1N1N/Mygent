package local.mygent.app;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.UUID;
import java.util.regex.Pattern;

/** Short-lived Android Storage Access Framework grants. Web code can supply
 * only relative child names. All document IDs originate in the chosen provider. */
final class DocumentFolders {
    private static final int MAX = 1024 * 1024;
    private static final Pattern PRIVATE = Pattern.compile(
            "(?i)\\.git|\\.svn|\\.ssh|\\.gnupg|node_modules|\\.env(?:\\..*)?|\\.npmrc|id_(?:rsa|ed25519)|.*\\.(?:pem|p12|key|gguf|safetensors|onnx)");
    private static final String[] COLUMNS = {
            Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE
    };
    private final ContentResolver resolver;
    private volatile Grant read, edit;

    private record Grant(Uri root, String token, boolean locked) {}
    private record Item(Uri uri, String name, boolean folder) {}

    DocumentFolders(ContentResolver resolver) { this.resolver = resolver; }

    void clear() { read = null; edit = null; }

    private void check(Grant grant) throws IOException {
        if (grant == null || (grant.locked ? read : edit) != grant) throw new IOException();
    }

    private static boolean valid(String name) {
        return name != null && !name.isEmpty() && name.length() <= 192
                && !name.endsWith(".") && !name.endsWith(" ")
                && name.codePoints().noneMatch(c -> c == '/' || c == '\\' || c == ':'
                    || Character.isISOControl(c) || Character.getType(c) == Character.FORMAT);
    }

    JSONObject select(Uri tree, boolean locked) throws IOException, JSONException {
        if (!"content".equals(tree.getScheme()) || !DocumentsContract.isTreeUri(tree)) throw new IOException();
        Uri root = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        String name;
        try (Cursor c = resolver.query(root, COLUMNS, null, null, null)) {
            if (c == null || !c.moveToFirst() || !Document.MIME_TYPE_DIR.equals(c.getString(2))) throw new IOException();
            name = c.getString(1);
            if (!valid(name) || (locked && PRIVATE.matcher(name).matches())) throw new IOException();
        }
        Grant grant = new Grant(root, UUID.randomUUID().toString(), locked);
        if (locked) read = grant;
        else edit = grant;
        return new JSONObject().put("name", name).put("token", grant.token);
    }

    private LinkedHashMap<String, Item> children(Grant grant, Uri parent) throws IOException {
        check(grant);
        Uri list = DocumentsContract.buildChildDocumentsUriUsingTree(grant.root, DocumentsContract.getDocumentId(parent));
        LinkedHashMap<String, Item> items = new LinkedHashMap<>();
        try (Cursor c = resolver.query(list, COLUMNS, null, null, null)) {
            if (c == null || c.getExtras().getBoolean(DocumentsContract.EXTRA_LOADING, false)) throw new IOException();
            int count = 0;
            while (c.moveToNext()) {
                if (++count > 2000) throw new IOException();
                String name = c.getString(1);
                if (!valid(name) || (grant.locked && PRIVATE.matcher(name).matches())) continue;
                Uri uri = DocumentsContract.buildDocumentUriUsingTree(grant.root, c.getString(0));
                if (uri.equals(grant.root) || uri.equals(parent)) throw new IOException();
                Item item = new Item(uri, name, Document.MIME_TYPE_DIR.equals(c.getString(2)));
                if (items.put(name, item) != null) throw new IOException();
            }
        }
        return items;
    }

    private Item create(Grant grant, Uri parent, String name, boolean folder) throws IOException {
        check(grant);
        if (grant.locked) throw new IOException();
        Uri uri = DocumentsContract.createDocument(resolver, parent, folder ? Document.MIME_TYPE_DIR : "text/plain", name);
        Item child = children(grant, parent).get(name);
        if (uri == null || child == null || child.folder != folder || !child.uri.equals(uri))
            throw new IOException();
        return child;
    }

    private String text(Grant grant, Item item) throws IOException {
        check(grant);
        if (item == null || item.folder) throw new IOException();
        try (InputStream in = resolver.openInputStream(item.uri)) {
            if (in == null) throw new IOException();
            byte[] data = in.readNBytes(MAX + 1);
            if (data.length > MAX) throw new IOException();
            String result = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(data)).toString();
            if (result.indexOf(0) >= 0) throw new IOException();
            return result;
        }
    }

    JSONObject operation(JSONObject request) throws IOException, JSONException {
        JSONObject response = new JSONObject();
        String token = request.getString("token"), op = request.getString("action");
        Grant grant = request.optBoolean("readOnly", false) ? read : edit;
        if (grant == null || !grant.token.equals(token)) throw new IOException();
        if (op.equals("close")) {
            if (grant.locked) read = null;
            else edit = null;
            return response;
        }
        boolean directory = op.equals("mkdir") || op.equals("list") || op.equals("folder");
        String path = request.getString("path");
        if (!path.startsWith("/") || path.length() > 1024 || (path.equals("/") && !directory)) throw new IOException();
        String[] parts = path.equals("/") ? new String[0] : path.substring(1).split("/", -1);
        if (parts.length > 64) throw new IOException();
        for (String part : parts)
            if (!valid(part) || (grant.locked && PRIVATE.matcher(part).matches())) throw new IOException();
        Uri parent = grant.root;
        for (int i = 0; i < parts.length - (directory ? 0 : 1); i++) {
            Item entry = children(grant, parent).get(parts[i]);
            if (entry == null && op.equals("mkdir")) entry = create(grant, parent, parts[i], true);
            if (entry == null || !entry.folder) throw new IOException();
            parent = entry.uri;
        }
        if (directory) {
            if (op.equals("list")) {
                JSONArray entries = new JSONArray();
                for (Item item : children(grant, parent).values()) entries.put(item.name + (item.folder ? "/" : ""));
                response.put("entries", entries);
            }
            return response;
        }
        String name = parts[parts.length - 1];
        Item item = children(grant, parent).get(name);
        if (op.equals("read"))
            return item == null ? response.put("missing", true) : response.put("text", text(grant, item));
        if (grant.locked) throw new IOException();
        if (op.equals("remove")) {
            check(grant);
            // Some providers treat deleting an empty dir as recursive. Never request it.
            if (item == null || item.folder || !DocumentsContract.deleteDocument(resolver, item.uri))
                throw new IOException();
            return response;
        }
        if (!op.equals("write")) throw new IOException();
        String value = request.getString("text");
        byte[] data = value.getBytes(StandardCharsets.UTF_8);
        if (data.length > MAX || value.indexOf(0) >= 0 || !new String(data, StandardCharsets.UTF_8).equals(value))
            throw new IOException();
        if (!request.has("expected") || (item == null ? !request.isNull("expected")
                : !text(grant, item).equals(request.opt("expected"))))
            return response.put("error", "The file changed. Reopen it before saving.");
        if (item == null) item = create(grant, parent, name, false);
        check(grant);
        try (OutputStream stream = resolver.openOutputStream(item.uri, "wt")) {
            if (stream == null) throw new IOException();
            stream.write(data);
        }
        if (!value.equals(text(grant, item))) throw new IOException();
        return response.put("bytes", data.length);
    }
}
