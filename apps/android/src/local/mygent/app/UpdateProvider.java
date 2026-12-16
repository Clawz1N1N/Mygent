package local.mygent.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

public final class UpdateProvider extends ContentProvider {
    static final String BASE = "content://local.mygent.app.updates/";
    static final String TYPE = "application/vnd.android.package-archive";

    @Override public boolean onCreate() { return true; }

    private File file(Uri uri) {
        String name = uri.getLastPathSegment();
        if (name == null || !name.matches("update-[0-9a-f-]{36}\\.apk") ||
                !uri.toString().equals(BASE + name)) throw new SecurityException();
        return new File(getContext().getCacheDir(), name);
    }

    @Override public String getType(Uri uri) { return TYPE; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new SecurityException();
        return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri uri, String[] columns, String selection, String[] args, String order) {
        File apk = file(uri);
        if (columns == null) columns = new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor result = new MatrixCursor(columns);
        MatrixCursor.RowBuilder row = result.newRow();
        for (String key : columns) {
            if (OpenableColumns.DISPLAY_NAME.equals(key)) row.add(UpdatePolicy.ASSET);
            else if (OpenableColumns.SIZE.equals(key)) row.add(apk.length());
            else row.add(null);
        }
        return result;
    }
    @Override public int delete(Uri uri, String selection, String[] args) { throw new SecurityException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { throw new SecurityException(); }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new SecurityException(); }
}
