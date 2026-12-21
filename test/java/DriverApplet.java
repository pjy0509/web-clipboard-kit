package harness;

import java.applet.Applet;

/** Runs inside appletviewer beside the kit's applet and calls it as a page would. */
public class DriverApplet extends Applet {
    public void start() {
        new Thread(new Runnable() {
            public void run() {
                try {
                    Applet kit = null;

                    for (int i = 0; i < 100 && kit == null; i++) {
                        kit = getAppletContext().getApplet("kit");
                        if (kit == null) Thread.sleep(100);
                    }

                    Class type = kit.getClass();
                    Object written = type.getMethod("writeText", new Class[]{String.class}).invoke(kit, new Object[]{getParameter("text")});
                    Object read = type.getMethod("readText", new Class[0]).invoke(kit, new Object[0]);

                    System.out.println("appletviewer written=[" + written + "] read=[" + read + "]");
                } catch (Throwable error) {
                    System.out.println("appletviewer failed " + error);
                }
            }
        }).start();
    }
}
