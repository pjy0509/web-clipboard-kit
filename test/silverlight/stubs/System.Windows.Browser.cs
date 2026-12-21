// Reference stub of Silverlight's System.Windows.Browser 2.0.5.0: the HTML bridge members
// WebClipboardKit.dll references and their base types, declared as Silverlight declares them
// (Microsoft's Silverlight docs; Moonlight's class/System.Windows.Browser). Bodies are never run.
[assembly: System.Reflection.AssemblyVersion("2.0.5.0")]

namespace System.Windows.Browser
{
    public class ScriptObject
    {
        internal ScriptObject() { }
        public virtual object Invoke(string name, params object[] args) { throw null; }
    }

    public abstract class HtmlObject : ScriptObject
    {
        internal HtmlObject() { }
    }

    public sealed class HtmlWindow : HtmlObject
    {
        internal HtmlWindow() { }
    }

    public sealed class HtmlElement : HtmlObject
    {
        internal HtmlElement() { }
        public string Id { get { throw null; } set { } }
    }

    public static class HtmlPage
    {
        public static HtmlWindow Window { get { throw null; } }
        public static HtmlElement Plugin { get { throw null; } }
    }
}
