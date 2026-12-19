package com.aedstudiocreative.sigpack;

import android.app.AlertDialog;
import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private boolean exitDialogShowing = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() != null
                        && getBridge().getWebView() != null
                        && getBridge().getWebView().canGoBack()) {
                    getBridge().getWebView().goBack();
                    return;
                }
                showExitConfirmationDialog();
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
}
