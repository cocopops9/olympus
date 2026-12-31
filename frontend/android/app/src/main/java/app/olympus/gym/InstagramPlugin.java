package app.olympus.gym;

import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * Hands a picture straight to Instagram's story or post editor, so the shape that was drawn for
 * one cannot end up in the other (the system share sheet lets any shape go to either).
 *
 * Usage from JS:
 *   const Instagram = registerPlugin('Instagram');
 *   await Instagram.share({ uri: 'file://…/olympus.png', story: true });
 */
@CapacitorPlugin(name = "Instagram")
public class InstagramPlugin extends Plugin {

    private static final String PACKAGE = "com.instagram.android";

    @PluginMethod
    public void share(PluginCall call) {
        String path = call.getString("uri");
        if (path == null || path.isEmpty()) {
            call.reject("uri is required");
            return;
        }
        boolean story = Boolean.TRUE.equals(call.getBoolean("story", true));

        Intent intent = new Intent(Intent.ACTION_SEND);
        intent.setType("image/png");
        intent.setPackage(PACKAGE);
        List<String> activities = new ArrayList<>();
        for (ResolveInfo found : getContext().getPackageManager().queryIntentActivities(intent, 0)) {
            activities.add(found.activityInfo.name);
        }
        String target = InstagramTarget.pick(activities, story);
        if (target == null) {
            call.reject("Instagram is not available");
            return;
        }

        try {
            Uri uri = FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    new File(Uri.parse(path).getPath())
            );
            intent.setClassName(PACKAGE, target);
            intent.putExtra(Intent.EXTRA_STREAM, uri);
            intent.setClipData(ClipData.newRawUri("", uri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open Instagram: " + e.getMessage());
        }
    }
}
