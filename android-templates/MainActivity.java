package com.aedstudiocreative.sigpack;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.drawable.ColorDrawable;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int REQ_STORAGE_PERMISSION = 1001;
    private static final int REQ_PICK_OUTPUT_FOLDER = 2001;
    private static final int REQ_PICK_INPUT_FOLDER = 2002;
    private static final String PREFS_NAME = "sigpack_prefs";
    private static final String PREF_OUTPUT_TREE_URI = "output_tree_uri";
    private static final String PREF_OUTPUT_FOLDER_NAME = "output_folder_name";

    private boolean exitDialogShowing = false;
    private final ConcurrentHashMap<String, TransferSession> activeTransfers = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, InputFileHandle> inputFiles = new ConcurrentHashMap<>();

    private static class TransferSession {
        final OutputStream outputStream;
        final Uri mediaUri;
        final Uri safDocUri;
        final File legacyFile;
        final String displayPath;

        TransferSession(
                OutputStream outputStream,
                Uri mediaUri,
                Uri safDocUri,
                File legacyFile,
                String displayPath
        ) {
            this.outputStream = outputStream;
            this.mediaUri = mediaUri;
            this.safDocUri = safDocUri;
            this.legacyFile = legacyFile;
            this.displayPath = displayPath;
        }
    }

    private static class InputFileHandle {
        final Uri uri;
        InputStream stream;
        long offset;

        InputFileHandle(Uri uri) {
            this.uri = uri;
            this.stream = null;
            this.offset = 0;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setBackgroundDrawable(new ColorDrawable(0xFF0B1120));

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                        this,
                        new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE},
                        REQ_STORAGE_PERMISSION
                );
            }
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.setBackgroundColor(0xFF0B1120);
            webView.addJavascriptInterface(new SigPackNativeBridge(), "SigPackNative");
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() != null && getBridge().getWebView() != null) {
                    WebView webView = getBridge().getWebView();
                    webView.evaluateJavascript(
                            "(function(){ return Boolean(window.__sigpackCloseOverlay && window.__sigpackCloseOverlay()); })()",
                            result -> {
                                if ("true".equals(result)) {
                                    return;
                                }
                                if (webView.canGoBack()) {
                                    webView.goBack();
                                    return;
                                }
                                showExitConfirmationDialog();
                            }
                    );
                } else {
                    showExitConfirmationDialog();
                }
            }
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);

        if (requestCode == REQ_PICK_OUTPUT_FOLDER) {
            handleOutputFolderResult(resultCode, data);
        } else if (requestCode == REQ_PICK_INPUT_FOLDER) {
            handleInputFolderResult(resultCode, data);
        }
    }

    private void handleOutputFolderResult(int resultCode, Intent data) {
        try {
            if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) {
                JSONObject payload = new JSONObject();
                payload.put("cancelled", true);
                dispatchJsEvent("window.__sigpackOnOutputFolderPicked", payload.toString());
                return;
            }

            Uri treeUri = data.getData();
            int takeFlags = data.getFlags()
                    & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if (takeFlags == 0) {
                takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            }
            try {
                getContentResolver().takePersistableUriPermission(treeUri, takeFlags);
            } catch (SecurityException ignored) {
                // Some custom document providers do not grant persistable flags
            }

            String folderName = extractFolderDisplayName(treeUri);
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            prefs.edit()
                    .putString(PREF_OUTPUT_TREE_URI, treeUri.toString())
                    .putString(PREF_OUTPUT_FOLDER_NAME, folderName)
                    .apply();

            JSONObject payload = new JSONObject();
            payload.put("name", folderName);
            payload.put("uri", treeUri.toString());
            dispatchJsEvent("window.__sigpackOnOutputFolderPicked", payload.toString());
        } catch (Exception e) {
            try {
                JSONObject payload = new JSONObject();
                payload.put("error", e.getMessage() != null ? e.getMessage() : "Gagal memilih folder tujuan.");
                dispatchJsEvent("window.__sigpackOnOutputFolderPicked", payload.toString());
            } catch (Exception ignored) {
            }
        }
    }

    private void handleInputFolderResult(int resultCode, Intent data) {
        try {
            if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) {
                JSONObject payload = new JSONObject();
                payload.put("cancelled", true);
                dispatchJsEvent("window.__sigpackOnInputFolderPicked", payload.toString());
                return;
            }

            Uri treeUri = data.getData();
            ContentResolver resolver = getContentResolver();
            String treeDocId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, treeDocId);

            JSONArray filesArray = new JSONArray();
            String[] projection = new String[]{
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                    DocumentsContract.Document.COLUMN_SIZE
            };

            try (Cursor cursor = resolver.query(childrenUri, projection, null, null, null)) {
                if (cursor != null) {
                    while (cursor.moveToNext()) {
                        String docId = cursor.getString(0);
                        String displayName = cursor.getString(1);
                        String mime = cursor.getString(2);
                        long size = cursor.isNull(3) ? 0L : cursor.getLong(3);

                        if (displayName == null) continue;
                        if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) continue;
                        if (!displayName.toLowerCase().endsWith(".apk")) continue;

                        Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                        String handleId = UUID.randomUUID().toString();
                        inputFiles.put(handleId, new InputFileHandle(docUri));

                        JSONObject item = new JSONObject();
                        item.put("id", handleId);
                        item.put("name", displayName);
                        item.put("size", size);
                        filesArray.put(item);
                    }
                }
            }

            JSONObject payload = new JSONObject();
            payload.put("folderName", extractFolderDisplayName(treeUri));
            payload.put("files", filesArray);
            dispatchJsEvent("window.__sigpackOnInputFolderPicked", payload.toString());
        } catch (Exception e) {
            try {
                JSONObject payload = new JSONObject();
                payload.put("error", e.getMessage() != null ? e.getMessage() : "Gagal membaca folder APK.");
                dispatchJsEvent("window.__sigpackOnInputFolderPicked", payload.toString());
            } catch (Exception ignored) {
            }
        }
    }

    private void dispatchJsEvent(String fnName, String jsonPayload) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        String safeJson = JSONObject.quote(jsonPayload);
        runOnUiThread(() -> getBridge().getWebView().evaluateJavascript(
                "(function(){ if (typeof " + fnName + " === 'function') { " + fnName + "(JSON.parse(" + safeJson + ")); } })()",
                null
        ));
    }

    private String extractFolderDisplayName(Uri treeUri) {
        try {
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
            try (Cursor cursor = getContentResolver().query(
                    docUri,
                    new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME},
                    null,
                    null,
                    null
            )) {
                if (cursor != null && cursor.moveToFirst()) {
                    String name = cursor.getString(0);
                    if (name != null && !name.trim().isEmpty()) {
                        return name.trim();
                    }
                }
            }
            if (docId != null && docId.contains(":")) {
                String tail = docId.substring(docId.indexOf(':') + 1).trim();
                if (!tail.isEmpty()) return tail;
            }
        } catch (Exception ignored) {
        }
        return "Folder Pilihan";
    }

    private Uri getSavedOutputTreeUri() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String raw = prefs.getString(PREF_OUTPUT_TREE_URI, null);
        if (raw == null || raw.trim().isEmpty()) return null;
        try {
            return Uri.parse(raw);
        } catch (Exception e) {
            return null;
        }
    }

    private String getSavedOutputFolderName() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        Uri uri = getSavedOutputTreeUri();
        if (uri == null) return null;
        String cached = prefs.getString(PREF_OUTPUT_FOLDER_NAME, null);
        if (cached != null && !cached.trim().isEmpty()) return cached;
        return extractFolderDisplayName(uri);
    }

    private String findChildDocumentId(Uri treeUri, String parentDocId, String displayName, boolean mustBeDir) {
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        String[] projection = new String[]{
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE
        };
        try (Cursor cursor = getContentResolver().query(childrenUri, projection, null, null, null)) {
            if (cursor != null) {
                while (cursor.moveToNext()) {
                    String docId = cursor.getString(0);
                    String name = cursor.getString(1);
                    String mime = cursor.getString(2);
                    boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);
                    if (name != null && name.equals(displayName) && isDir == mustBeDir) {
                        return docId;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private String resolveUniqueSafFileName(Uri treeUri, String parentDocId, String desiredName) {
        if (findChildDocumentId(treeUri, parentDocId, desiredName, false) == null) {
            return desiredName;
        }
        int dot = desiredName.lastIndexOf('.');
        String base = dot > 0 ? desiredName.substring(0, dot) : desiredName;
        String ext = dot > 0 ? desiredName.substring(dot) : "";
        for (int i = 1; i < 100; i++) {
            String candidate = base + "-" + i + ext;
            if (findChildDocumentId(treeUri, parentDocId, candidate, false) == null) {
                return candidate;
            }
        }
        return base + "-" + System.currentTimeMillis() + ext;
    }

    private void showExitConfirmationDialog() {
        if (exitDialogShowing || isFinishing()) {
            return;
        }
        exitDialogShowing = true;

        new AlertDialog.Builder(this)
                .setTitle("Keluar dari Aplikasi?")
                .setMessage("Apakah Anda yakin ingin keluar dari SigPack?")
                .setCancelable(true)
                .setNegativeButton("Batal", (dialog, which) -> dialog.dismiss())
                .setPositiveButton("Ya, Keluar", (dialog, which) -> {
                    dialog.dismiss();
                    finish();
                })
                .setOnDismissListener(dialog -> exitDialogShowing = false)
                .show();
    }

    @Override
    public void onDestroy() {
        for (String id : activeTransfers.keySet()) {
            cleanupTransfer(id, true);
        }
        for (String id : inputFiles.keySet()) {
            closeInputFile(id);
        }
        super.onDestroy();
    }

    private void closeInputFile(String fileId) {
        InputFileHandle handle = inputFiles.remove(fileId);
        if (handle != null && handle.stream != null) {
            try {
                handle.stream.close();
            } catch (Exception ignored) {
            }
        }
    }

    private void cleanupTransfer(String transferId, boolean deleteFile) {
        TransferSession session = activeTransfers.remove(transferId);
        if (session == null) return;
        try {
            session.outputStream.close();
        } catch (Exception ignored) {
        }
        if (deleteFile) {
            if (session.mediaUri != null) {
                try {
                    getContentResolver().delete(session.mediaUri, null, null);
                } catch (Exception ignored) {
                }
            } else if (session.safDocUri != null) {
                try {
                    DocumentsContract.deleteDocument(getContentResolver(), session.safDocUri);
                } catch (Exception ignored) {
                }
            } else if (session.legacyFile != null && session.legacyFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                session.legacyFile.delete();
            }
        }
    }

    private String sanitizeSegment(String value, String fallback) {
        if (value == null) return fallback;
        String cleaned = value.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        return cleaned.isEmpty() ? fallback : cleaned;
    }

    private String ensureSigPackFolder(String raw) {
        String base = sanitizeSegment(raw, "SigPack");
        if (!base.toLowerCase().contains("sigpack")) {
            return "SigPack-" + base;
        }
        return base;
    }

    private String ensureSigPackFileName(String raw, String fallbackName) {
        String base = sanitizeSegment(raw, fallbackName);
        if (base.toLowerCase().contains("sigpack")) {
            return base;
        }
        int dot = base.lastIndexOf('.');
        if (dot > 0) {
            return base.substring(0, dot) + "-SigPack" + base.substring(dot);
        }
        return base + "-SigPack";
    }

    private class SigPackNativeBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public boolean supportsFolderPicker() {
            return true;
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void pickOutputFolder() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                    intent.addFlags(
                            Intent.FLAG_GRANT_READ_URI_PERMISSION
                                    | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                                    | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                                    | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
                    );
                    Uri current = getSavedOutputTreeUri();
                    if (current != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, current);
                    }
                    startActivityForResult(intent, REQ_PICK_OUTPUT_FOLDER);
                } catch (Exception e) {
                    try {
                        JSONObject payload = new JSONObject();
                        payload.put("error", e.getMessage() != null ? e.getMessage() : "Pemilih folder tidak tersedia di perangkat ini.");
                        dispatchJsEvent("window.__sigpackOnOutputFolderPicked", payload.toString());
                    } catch (Exception ignored) {
                    }
                }
            });
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void pickInputApkFolder() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(intent, REQ_PICK_INPUT_FOLDER);
                } catch (Exception e) {
                    try {
                        JSONObject payload = new JSONObject();
                        payload.put("error", e.getMessage() != null ? e.getMessage() : "Pemilih folder tidak tersedia di perangkat ini.");
                        dispatchJsEvent("window.__sigpackOnInputFolderPicked", payload.toString());
                    } catch (Exception ignored) {
                    }
                }
            });
        }

        @JavascriptInterface
        public String readInputFileChunk(String fileId, int maxBytes) {
            InputFileHandle handle = inputFiles.get(fileId);
            if (handle == null) return "ERROR:File tidak ditemukan.";
            try {
                if (handle.stream == null) {
                    handle.stream = getContentResolver().openInputStream(handle.uri);
                    if (handle.stream == null) {
                        return "ERROR:Tidak dapat membuka file APK.";
                    }
                }
                int chunkSize = Math.max(1024, Math.min(maxBytes, 512 * 1024));
                byte[] buffer = new byte[chunkSize];
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                int total = 0;
                while (total < chunkSize) {
                    int read = handle.stream.read(buffer, 0, chunkSize - total);
                    if (read == -1) break;
                    out.write(buffer, 0, read);
                    total += read;
                }
                if (total == 0) {
                    return "EOF:";
                }
                handle.offset += total;
                return "DATA:" + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
            } catch (Exception e) {
                closeInputFile(fileId);
                return "ERROR:" + (e.getMessage() != null ? e.getMessage() : "Gagal membaca file APK.");
            }
        }

        @JavascriptInterface
        public void releaseInputFile(String fileId) {
            closeInputFile(fileId);
        }

        @JavascriptInterface
        public String getPickedOutputFolderName() {
            String name = getSavedOutputFolderName();
            return name != null ? name : "";
        }

        @JavascriptInterface
        public void clearPickedOutputFolder() {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            prefs.edit()
                    .remove(PREF_OUTPUT_TREE_URI)
                    .remove(PREF_OUTPUT_FOLDER_NAME)
                    .apply();
        }

        @JavascriptInterface
        public String beginSaveToPickedFolder(String fileName, String mimeType, String subfolder, boolean overwrite) {
            try {
                Uri treeUri = getSavedOutputTreeUri();
                if (treeUri == null) {
                    return "ERROR:Folder tujuan belum dipilih.";
                }

                String safeMime = (mimeType == null || mimeType.trim().isEmpty())
                        ? "application/octet-stream"
                        : mimeType.trim();
                String lowerName = fileName != null ? fileName.toLowerCase() : "";
                boolean isSignedArtifact = lowerName.endsWith(".apk") || lowerName.endsWith(".zip");
                String safeName = isSignedArtifact
                        ? ensureSigPackFileName(fileName, "SigPack-output.apk")
                        : sanitizeSegment(fileName, "output");
                String safeSub = (subfolder != null && !subfolder.trim().isEmpty())
                        ? ensureSigPackFolder(subfolder)
                        : "";

                ContentResolver resolver = getContentResolver();
                String targetDirDocId = DocumentsContract.getTreeDocumentId(treeUri);
                String folderName = getSavedOutputFolderName();
                if (folderName == null || folderName.isEmpty()) folderName = "Folder Pilihan";
                String displayPrefix = folderName;

                if (!safeSub.isEmpty()) {
                    String existingSubId = findChildDocumentId(treeUri, targetDirDocId, safeSub, true);
                    if (existingSubId != null) {
                        targetDirDocId = existingSubId;
                    } else {
                        Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, targetDirDocId);
                        Uri createdSubUri = DocumentsContract.createDocument(
                                resolver,
                                parentUri,
                                DocumentsContract.Document.MIME_TYPE_DIR,
                                safeSub
                        );
                        if (createdSubUri == null) {
                            return "ERROR:Tidak dapat membuat subfolder \"" + safeSub + "\" di folder tujuan.";
                        }
                        targetDirDocId = DocumentsContract.getDocumentId(createdSubUri);
                    }
                    displayPrefix = folderName + "/" + safeSub;
                }

                String finalName = safeName;
                Uri docUri = null;
                if (overwrite) {
                    String existingFileId = findChildDocumentId(treeUri, targetDirDocId, safeName, false);
                    if (existingFileId != null) {
                        Uri existingUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, existingFileId);
                        try {
                            DocumentsContract.deleteDocument(resolver, existingUri);
                        } catch (Exception ignored) {
                            docUri = existingUri;
                        }
                    }
                } else {
                    finalName = resolveUniqueSafFileName(treeUri, targetDirDocId, safeName);
                }

                if (docUri == null) {
                    Uri targetDirUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, targetDirDocId);
                    docUri = DocumentsContract.createDocument(resolver, targetDirUri, safeMime, finalName);
                }
                if (docUri == null) {
                    return "ERROR:Tidak dapat membuat file di folder tujuan. Pilih ulang folder.";
                }

                OutputStream os = resolver.openOutputStream(docUri, "wt");
                if (os == null) {
                    os = resolver.openOutputStream(docUri);
                }
                if (os == null) {
                    try {
                        DocumentsContract.deleteDocument(resolver, docUri);
                    } catch (Exception ignored) {
                    }
                    return "ERROR:Tidak dapat membuka stream tulis ke folder tujuan.";
                }

                String id = UUID.randomUUID().toString();
                activeTransfers.put(
                        id,
                        new TransferSession(os, null, docUri, null, displayPrefix + "/" + finalName)
                );
                return id;
            } catch (SecurityException se) {
                return "ERROR:Izin akses folder sudah kedaluwarsa. Silakan tekan Pilih Folder lagi.";
            } catch (Exception e) {
                return "ERROR:" + (e.getMessage() != null ? e.getMessage() : "Gagal menyimpan file ke folder tujuan.");
            }
        }

        @JavascriptInterface
        public String beginSave(String fileName, String mimeType, String subfolder) {
            try {
                String lowerName = fileName != null ? fileName.toLowerCase() : "";
                boolean isSignedArtifact = lowerName.endsWith(".apk") || lowerName.endsWith(".zip");
                String safeName = isSignedArtifact
                        ? ensureSigPackFileName(fileName, "SigPack-output.apk")
                        : sanitizeSegment(fileName, "output");
                String safeSub = ensureSigPackFolder(subfolder);
                String safeMime = (mimeType == null || mimeType.trim().isEmpty())
                        ? "application/octet-stream"
                        : mimeType.trim();

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                    values.put(
                            MediaStore.Downloads.RELATIVE_PATH,
                            Environment.DIRECTORY_DOWNLOADS + "/" + safeSub
                    );
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) {
                        return "ERROR:Tidak dapat membuat file di folder Download.";
                    }
                    OutputStream os = resolver.openOutputStream(uri);
                    if (os == null) {
                        resolver.delete(uri, null, null);
                        return "ERROR:Tidak dapat membuka stream tulis ke Download.";
                    }
                    String id = UUID.randomUUID().toString();
                    activeTransfers.put(
                            id,
                            new TransferSession(os, uri, null, null, "Download/" + safeSub + "/" + safeName)
                    );
                    return id;
                } else {
                    if (ContextCompat.checkSelfPermission(
                            MainActivity.this,
                            Manifest.permission.WRITE_EXTERNAL_STORAGE
                    ) != PackageManager.PERMISSION_GRANTED) {
                        return "ERROR:Izin penyimpanan belum diberikan. Aktifkan izin di Pengaturan aplikasi.";
                    }
                    File downloadsRoot = Environment.getExternalStoragePublicDirectory(
                            Environment.DIRECTORY_DOWNLOADS
                    );
                    File targetDir = new File(downloadsRoot, safeSub);
                    if (!targetDir.exists() && !targetDir.mkdirs()) {
                        return "ERROR:Tidak dapat membuat folder Download/" + safeSub;
                    }
                    File targetFile = resolveUniqueFile(targetDir, safeName);
                    OutputStream os = new FileOutputStream(targetFile);
                    String id = UUID.randomUUID().toString();
                    activeTransfers.put(
                            id,
                            new TransferSession(
                                    os,
                                    null,
                                    null,
                                    targetFile,
                                    "Download/" + safeSub + "/" + targetFile.getName()
                            )
                    );
                    return id;
                }
            } catch (Exception e) {
                return "ERROR:" + (e.getMessage() != null ? e.getMessage() : "Gagal menyimpan file.");
            }
        }

        private File resolveUniqueFile(File dir, String desiredName) {
            File candidate = new File(dir, desiredName);
            if (!candidate.exists()) return candidate;
            int dot = desiredName.lastIndexOf('.');
            String base = dot > 0 ? desiredName.substring(0, dot) : desiredName;
            String ext = dot > 0 ? desiredName.substring(dot) : "";
            for (int i = 1; i < 100; i++) {
                File next = new File(dir, base + "-" + i + ext);
                if (!next.exists()) return next;
            }
            return new File(dir, base + "-" + System.currentTimeMillis() + ext);
        }

        @JavascriptInterface
        public boolean writeChunk(String transferId, String base64Chunk) {
            TransferSession session = activeTransfers.get(transferId);
            if (session == null || base64Chunk == null) return false;
            try {
                byte[] bytes = Base64.decode(base64Chunk, Base64.DEFAULT);
                session.outputStream.write(bytes);
                return true;
            } catch (Exception e) {
                cleanupTransfer(transferId, true);
                return false;
            }
        }

        @JavascriptInterface
        public String finishSave(String transferId) {
            TransferSession session = activeTransfers.remove(transferId);
            if (session == null) {
                return "ERROR:Sesi penyimpanan tidak ditemukan.";
            }
            try {
                session.outputStream.flush();
                session.outputStream.close();

                if (session.mediaUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.IS_PENDING, 0);
                    getContentResolver().update(session.mediaUri, values, null, null);
                } else if (session.legacyFile != null) {
                    MediaScannerConnection.scanFile(
                            MainActivity.this,
                            new String[]{session.legacyFile.getAbsolutePath()},
                            null,
                            null
                    );
                }
                return "OK:" + session.displayPath;
            } catch (Exception e) {
                if (session.mediaUri != null) {
                    try {
                        getContentResolver().delete(session.mediaUri, null, null);
                    } catch (Exception ignored) {
                    }
                } else if (session.safDocUri != null) {
                    try {
                        DocumentsContract.deleteDocument(getContentResolver(), session.safDocUri);
                    } catch (Exception ignored) {
                    }
                }
                return "ERROR:" + (e.getMessage() != null ? e.getMessage() : "Gagal menyelesaikan file.");
            }
        }

        @JavascriptInterface
        public void abortSave(String transferId) {
            cleanupTransfer(transferId, true);
        }

        @JavascriptInterface
        public String getAppVersionName() {
            try {
                android.content.pm.PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                return info.versionName != null ? info.versionName : "1.0.0";
            } catch (Exception e) {
                return "1.0.0";
            }
        }

        @JavascriptInterface
        public int getAppVersionCode() {
            try {
                android.content.pm.PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    return (int) info.getLongVersionCode();
                }
                return info.versionCode;
            } catch (Exception e) {
                return 100;
            }
        }

        @JavascriptInterface
        public boolean openExternalUrl(String url) {
            if (url == null || url.trim().isEmpty()) return false;
            try {
                Uri uri = Uri.parse(url.trim());
                String scheme = uri.getScheme();
                String host = uri.getHost();
                if (!"https".equalsIgnoreCase(scheme) || host == null) {
                    return false;
                }
                String lowerHost = host.toLowerCase();
                boolean allowed = lowerHost.equals("github.com")
                        || lowerHost.equals("www.github.com")
                        || lowerHost.equals("githubusercontent.com")
                        || lowerHost.endsWith(".githubusercontent.com");
                if (!allowed) return false;

                Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                runOnUiThread(() -> {
                    try {
                        startActivity(intent);
                    } catch (Exception ignored) {
                        // no browser available
                    }
                });
                return true;
            } catch (Exception e) {
                return false;
            }
        }
    }
}
