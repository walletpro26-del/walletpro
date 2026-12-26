/*
 * Copyright 2020 Google Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package app.netlify.walletvibe.twa;

import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Matrix;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.DisplayMetrics;
import android.widget.ImageView;

import androidx.core.content.ContextCompat;



public class LauncherActivity
        extends com.google.androidbrowserhelper.trusted.LauncherActivity {
    

    

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Setting an orientation crashes the app due to the transparent background on Android 8.0
        // Oreo and below. We only set the orientation on Oreo and above. This only affects the
        // splash screen and Chrome will still respect the orientation.
        // See https://github.com/GoogleChromeLabs/bubblewrap/issues/496 for details.
        if (Build.VERSION.SDK_INT > Build.VERSION_CODES.O) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        } else {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
    }

    @Override
    protected ImageView.ScaleType getSplashImageScaleType() {
        return ImageView.ScaleType.MATRIX;
    }

    @Override
    protected Matrix getSplashImageTransformationMatrix() {
        Drawable drawable = ContextCompat.getDrawable(this, R.drawable.splash_mark);
        if (drawable == null) {
            return null;
        }
        int width = drawable.getIntrinsicWidth();
        int height = drawable.getIntrinsicHeight();
        if (width <= 0 || height <= 0) {
            return null;
        }
        DisplayMetrics metrics = getResources().getDisplayMetrics();
        float dx = (metrics.widthPixels - width) / 2f;
        float desiredTop = getResources().getDimensionPixelSize(R.dimen.splash_mark_top);
        // Clamp vertically on short split-screen or multi-window layouts so the emblem stays unobstructed.
        float maxTop = Math.max(0f, (metrics.heightPixels - height) * 0.45f);
        Matrix matrix = new Matrix();
        matrix.setTranslate(dx, Math.min(desiredTop, maxTop));
        return matrix;
    }

    @Override
    protected Uri getLaunchingUrl() {
        Uri uri = super.getLaunchingUrl();
        Uri launchUrl = Uri.parse(getString(R.string.launchUrl));
        if (!"https".equals(uri.getScheme()) || !launchUrl.getEncodedAuthority().equals(uri.getEncodedAuthority())) {
            return uri;
        }

        // Report the installed wrapper version only to WalletVibe's own site.
        Uri.Builder destination = uri.buildUpon().clearQuery();
        for (String name : uri.getQueryParameterNames()) {
            if (!"wv_android".equals(name)) {
                for (String value : uri.getQueryParameters(name)) {
                    destination.appendQueryParameter(name, value);
                }
            }
        }
        return destination.appendQueryParameter("wv_android", getDirectInstallVersion()).build();
    }

    @SuppressWarnings("deprecation")
    private String getDirectInstallVersion() {
        if (!getResources().getBoolean(R.bool.directDistribution)) {
            return "play";
        }
        PackageManager packages = getPackageManager();
        try {
            String installer = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                    ? packages.getInstallSourceInfo(getPackageName()).getInstallingPackageName()
                    : packages.getInstallerPackageName(getPackageName());
            if ("com.android.vending".equals(installer)) {
                return "play";
            }
            PackageInfo installed = packages.getPackageInfo(getPackageName(), 0);
            long version = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? installed.getLongVersionCode() : installed.versionCode;
            return Long.toString(version);
        } catch (PackageManager.NameNotFoundException | SecurityException ignored) {
            return "unknown";
        }
    }
}
