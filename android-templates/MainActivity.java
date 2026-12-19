package com.aedstudiocreative.sigpack;

import android.Manifest;
import android.app.AlertDialog;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.pm.PackageManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

public class MainActivity extends BridgeActivity {
    private static final int REQ_STORAGE_PERMISSION = 1001;
    private boolean exitDialogShowing = false;
    private final ConcurrentHashMap<String, TransferSession> activeTransfers = new ConcurrentHashMap<>();

    private static class TransferSession {
        final OutputStream outputStream;
        final Uri mediaUri;
        final File legacyFile;
        final String displayPath;

        TransferSession(OutputStream outputStream, Uri mediaUri, File legacyFile, String displayPath) {
            this.outputStream = outputStream;
            this.mediaUri = mediaUri;
            this.legacyFile = legacyFile;
            this.displayPath = displayPath;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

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
        super.onDestroy();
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

    private class SigPackNativeBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public String beginSave(String fileName, String mimeType, String subfolder) {
            try {
                String safeName = sanitizeSegment(fileName, "output.apk");
                String safeSub = sanitizeSegment(subfolder, "SigPack");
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
                            new TransferSession(os, uri, null, "Download/" + safeSub + "/" + safeName)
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
                }
                return "ERROR:" + (e.getMessage() != null ? e.getMessage() : "Gagal menyelesaikan file.");
            }
        }

        @JavascriptInterface
        public void abortSave(String transferId) {
            cleanupTransfer(transferId, true);
        }
    }
}
