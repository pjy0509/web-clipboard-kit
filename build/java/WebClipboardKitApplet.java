import java.applet.Applet;
import java.awt.Image;
import java.awt.Toolkit;
import java.awt.datatransfer.Clipboard;
import java.awt.datatransfer.ClipboardOwner;
import java.awt.datatransfer.DataFlavor;
import java.awt.datatransfer.Transferable;
import java.awt.datatransfer.UnsupportedFlavorException;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.Reader;
import java.lang.reflect.Method;
import java.security.AccessController;
import java.security.PrivilegedAction;
import java.util.ArrayList;
import java.util.List;

import javax.imageio.ImageIO;

/**
 * The Java fallback of web-clipboard-kit. Java 5 class files; anything newer is
 * reached by reflection, as is the browser's JSObject and the JNLP ClipboardService.
 */
public class WebClipboardKitApplet extends Applet {
    private static final String ENTRY = "__webClipboardKit";
    private static final String FORMATS = "text,html,image";
    private static final String HTML_MIME = "text/html";

    private String id;
    private volatile String error = "";

    public void init() {
        String given = getParameter("id");

        id = given != null && given.matches("^[A-Za-z0-9_-]{1,64}$") ? given : null;
    }

    public void start() {
        if (id == null) return;

        // Privileged, as start() may run on a caller's stack that may not read properties or reach the page.
        AccessController.doPrivileged(new PrivilegedAction() {
            public Object run() {
                callPage("ready", new Object[]{id, System.getProperty("java.version"), FORMATS});

                return null;
            }
        });
    }

    public String writeText(String text) {
        return write(new Payload(text, null, null));
    }

    public String writeHtml(String html, String text) {
        return write(new Payload(text, html, null));
    }

    public String writeImage(String base64Png) {
        try {
            BufferedImage image = ImageIO.read(new ByteArrayInputStream(Base64.decode(base64Png)));

            if (image == null) return fail("Not an image");

            return write(new Payload(null, null, image));
        } catch (Exception exception) {
            return fail(exception);
        }
    }

    public String readText() {
        Object value = read(DataFlavor.stringFlavor);

        return value instanceof String ? (String) value : null;
    }

    public String readHtml() {
        Transferable contents = contents();

        if (contents == null) return null;

        DataFlavor[] flavors = contents.getTransferDataFlavors();

        for (int i = 0; i < flavors.length; i++) {
            if (!HTML_MIME.equals(flavors[i].getPrimaryType() + "/" + flavors[i].getSubType())) continue;

            try {
                String html = asString(contents.getTransferData(flavors[i]), flavors[i]);

                if (html != null) return html;
            } catch (Exception exception) {
                fail(exception);
            }
        }

        return null;
    }

    public String readImage() {
        Object value = read(DataFlavor.imageFlavor);

        if (!(value instanceof Image)) return null;

        try {
            ByteArrayOutputStream png = new ByteArrayOutputStream();

            ImageIO.write(rendered((Image) value), "png", png);

            return Base64.encode(png.toByteArray());
        } catch (Exception exception) {
            fail(exception);

            return null;
        }
    }

    public String getError() {
        return error;
    }

    private String write(final Payload payload) {
        error = "";

        Object outcome = AccessController.doPrivileged(new PrivilegedAction() {
            public Object run() {
                try {
                    Clipboard clipboard = Toolkit.getDefaultToolkit().getSystemClipboard();

                    clipboard.setContents(payload, payload);

                    return "";
                } catch (SecurityException refused) {
                    return writeThroughJnlp(payload, refused);
                } catch (Exception exception) {
                    return message(exception);
                }
            }
        });

        String result = (String) outcome;

        error = result;

        return result;
    }

    private Object read(final DataFlavor flavor) {
        Transferable contents = contents();

        if (contents == null || !contents.isDataFlavorSupported(flavor)) return null;

        try {
            return contents.getTransferData(flavor);
        } catch (Exception exception) {
            fail(exception);

            return null;
        }
    }

    private Transferable contents() {
        error = "";

        return (Transferable) AccessController.doPrivileged(new PrivilegedAction() {
            public Object run() {
                try {
                    return Toolkit.getDefaultToolkit().getSystemClipboard().getContents(null);
                } catch (SecurityException refused) {
                    return readThroughJnlp(refused);
                } catch (Exception exception) {
                    fail(exception);

                    return null;
                }
            }
        });
    }

    // An applet the user has not trusted may still reach the clipboard through Java Web Start's service, which asks.
    private String writeThroughJnlp(Payload payload, SecurityException refused) {
        try {
            Object service = jnlpClipboard();

            if (service == null) return message(refused);

            Class type = Class.forName("javax.jnlp.ClipboardService");

            type.getMethod("setContents", new Class[]{Transferable.class}).invoke(service, new Object[]{payload});

            return "";
        } catch (Exception exception) {
            return message(exception);
        }
    }

    private Transferable readThroughJnlp(SecurityException refused) {
        try {
            Object service = jnlpClipboard();

            if (service == null) {
                fail(refused);

                return null;
            }

            Class type = Class.forName("javax.jnlp.ClipboardService");

            return (Transferable) type.getMethod("getContents", new Class[0]).invoke(service, new Object[0]);
        } catch (Exception exception) {
            fail(exception);

            return null;
        }
    }

    private static Object jnlpClipboard() {
        try {
            Class manager = Class.forName("javax.jnlp.ServiceManager");

            return manager.getMethod("lookup", new Class[]{String.class}).invoke(null, new Object[]{"javax.jnlp.ClipboardService"});
        } catch (Exception absent) {
            return null;
        }
    }

    private void callPage(String event, Object[] args) {
        try {
            Class type = Class.forName("netscape.javascript.JSObject");
            Object window = type.getMethod("getWindow", new Class[]{Applet.class}).invoke(null, new Object[]{this});

            if (window != null) type.getMethod("call", new Class[]{String.class, Object[].class}).invoke(window, new Object[]{ENTRY, args});
        } catch (Throwable ignored) {
            // No page (a test harness) or a page without the entry point: nothing to tell.
        }
    }

    private String fail(String message) {
        error = message;

        return message;
    }

    private String fail(Exception exception) {
        return fail(message(exception));
    }

    private static String message(Throwable throwable) {
        Throwable cause = throwable.getCause() != null && throwable instanceof java.lang.reflect.InvocationTargetException ? throwable.getCause() : throwable;
        String message = cause.getMessage();

        return message != null && message.length() > 0 ? message : cause.getClass().getName();
    }

    private static String asString(Object value, DataFlavor flavor) throws Exception {
        if (value instanceof String) return (String) value;

        if (value instanceof Reader) {
            Reader reader = (Reader) value;
            StringBuffer buffer = new StringBuffer();
            char[] chunk = new char[4096];

            for (int count = reader.read(chunk); count >= 0; count = reader.read(chunk)) buffer.append(chunk, 0, count);

            return buffer.toString();
        }

        if (value instanceof InputStream) {
            InputStream stream = (InputStream) value;
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];

            for (int count = stream.read(chunk); count >= 0; count = stream.read(chunk)) bytes.write(chunk, 0, count);

            String charset = flavor.getParameter("charset");

            return bytes.toString(charset != null ? charset : "UTF-8");
        }

        return null;
    }

    private static BufferedImage rendered(Image image) {
        if (image instanceof BufferedImage) return (BufferedImage) image;

        BufferedImage copy = new BufferedImage(Math.max(1, image.getWidth(null)), Math.max(1, image.getHeight(null)), BufferedImage.TYPE_INT_ARGB);

        copy.getGraphics().drawImage(image, 0, 0, null);

        return copy;
    }

    /** What one write puts on the clipboard: text, HTML and an image, each where given. */
    private static final class Payload implements Transferable, ClipboardOwner {
        private final String text;
        private final String html;
        private final Image image;
        private final DataFlavor[] flavors;

        Payload(String text, String html, Image image) {
            this.text = text;
            this.html = html;
            this.image = image;

            List list = new ArrayList();

            if (html != null) {
                // Java 7 names the HTML kinds a native clipboard tells apart; earlier ones map one plain text/html flavor.
                addStatic(list, "allHtmlFlavor");
                addStatic(list, "fragmentHtmlFlavor");
                addStatic(list, "selectionHtmlFlavor");

                if (list.isEmpty()) {
                    try {
                        list.add(new DataFlavor(HTML_MIME + ";class=java.lang.String"));
                    } catch (ClassNotFoundException impossible) {
                        // java.lang.String always loads.
                    }
                }
            }

            if (text != null) list.add(DataFlavor.stringFlavor);
            if (image != null) list.add(DataFlavor.imageFlavor);

            flavors = (DataFlavor[]) list.toArray(new DataFlavor[list.size()]);
        }

        private static void addStatic(List list, String name) {
            try {
                list.add(DataFlavor.class.getField(name).get(null));
            } catch (Exception absent) {
                // Before Java 7.
            }
        }

        public DataFlavor[] getTransferDataFlavors() {
            return (DataFlavor[]) flavors.clone();
        }

        public boolean isDataFlavorSupported(DataFlavor flavor) {
            for (int i = 0; i < flavors.length; i++) if (flavors[i].equals(flavor)) return true;

            return false;
        }

        public Object getTransferData(DataFlavor flavor) throws UnsupportedFlavorException {
            if (!isDataFlavorSupported(flavor)) throw new UnsupportedFlavorException(flavor);
            if (DataFlavor.imageFlavor.equals(flavor)) return image;
            if (DataFlavor.stringFlavor.equals(flavor)) return text;

            return html;
        }

        public void lostOwnership(Clipboard clipboard, Transferable contents) {
            // Nothing is held beyond the payload itself.
        }
    }

    /** RFC 4648 base64, as Java 5 has no public codec. */
    static final class Base64 {
        private static final char[] ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();

        static String encode(byte[] bytes) {
            StringBuffer out = new StringBuffer((bytes.length + 2) / 3 * 4);

            for (int i = 0; i < bytes.length; i += 3) {
                int b0 = bytes[i] & 0xff;
                int b1 = i + 1 < bytes.length ? bytes[i + 1] & 0xff : 0;
                int b2 = i + 2 < bytes.length ? bytes[i + 2] & 0xff : 0;

                out.append(ALPHABET[b0 >> 2]);
                out.append(ALPHABET[((b0 & 3) << 4) | (b1 >> 4)]);
                out.append(i + 1 < bytes.length ? ALPHABET[((b1 & 15) << 2) | (b2 >> 6)] : '=');
                out.append(i + 2 < bytes.length ? ALPHABET[b2 & 63] : '=');
            }

            return out.toString();
        }

        static byte[] decode(String text) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(text.length() * 3 / 4);
            int buffer = 0;
            int bits = 0;

            for (int i = 0; i < text.length(); i++) {
                int value = valueOf(text.charAt(i));

                if (value < 0) continue;

                buffer = (buffer << 6) | value;
                bits += 6;

                if (bits >= 8) {
                    bits -= 8;
                    out.write((buffer >> bits) & 0xff);
                }
            }

            return out.toByteArray();
        }

        private static int valueOf(char c) {
            if (c >= 'A' && c <= 'Z') return c - 'A';
            if (c >= 'a' && c <= 'z') return c - 'a' + 26;
            if (c >= '0' && c <= '9') return c - '0' + 52;
            if (c == '+' || c == '-') return 62;
            if (c == '/' || c == '_') return 63;

            return -1;
        }
    }
}
