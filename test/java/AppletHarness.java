package harness;

import java.applet.Applet;
import java.applet.AppletContext;
import java.applet.AppletStub;
import java.awt.Toolkit;
import java.net.URL;

/** Drives the applet's public methods from code that holds no permission, as a page's script does. */
public class AppletHarness {
    public static void main(String[] args) throws Exception {
        Applet applet = (Applet) Class.forName("WebClipboardKitApplet").newInstance();

        applet.setStub(new AppletStub() {
            public boolean isActive() { return true; }
            public URL getDocumentBase() { return null; }
            public URL getCodeBase() { return null; }
            public String getParameter(String name) { return "id".equals(name) ? "harness-1" : null; }
            public AppletContext getAppletContext() { return null; }
            public void appletResize(int width, int height) {}
        });
        applet.init();
        applet.start();

        String operation = args[0];
        Class type = applet.getClass();

        if ("unprivileged".equals(operation)) {
            try {
                Toolkit.getDefaultToolkit().getSystemClipboard();
                System.out.println("allowed");
            } catch (SecurityException expected) {
                System.out.println("refused");
            }
        } else if (operation.startsWith("write-")) {
            Object result = operation.equals("write-html")
                ? type.getMethod("writeHtml", new Class[]{String.class, String.class}).invoke(applet, new Object[]{args[1], args[2]})
                : type.getMethod(operation.equals("write-text") ? "writeText" : "writeImage", new Class[]{String.class}).invoke(applet, new Object[]{args[1]});

            System.out.println("[" + result + "]");
        } else {
            String method = operation.equals("read-text") ? "readText" : operation.equals("read-html") ? "readHtml" : "readImage";
            Object result = type.getMethod(method, new Class[0]).invoke(applet, new Object[0]);
            Object error = type.getMethod("getError", new Class[0]).invoke(applet, new Object[0]);

            System.out.println(result == null ? "null" : "[" + result + "]");
            System.err.println("error=[" + error + "]");
        }

        System.exit(0);
    }
}
