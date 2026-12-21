// Reference stub of Silverlight's System.Windows 2.0.5.0: the types and members
// WebClipboardKit.dll references and their base types, declared as Silverlight declares them.
// Sources: Microsoft's Silverlight docs (learn.microsoft.com, v=vs.95) and Moonlight
// (mono/moon class/System.Windows; src/uielement.h, src/panel.h for the declaring type of
// Cursor, Background and the mouse events). Bodies are never run.
[assembly: System.Reflection.AssemblyVersion("2.0.5.0")]

namespace System.Windows
{
    using System.Windows.Input;

    public abstract class DependencyObject
    {
        internal DependencyObject() { }
    }

    public abstract class UIElement : DependencyObject
    {
        internal UIElement() { }
        public event MouseEventHandler MouseEnter { add { } remove { } }
        public event MouseEventHandler MouseLeave { add { } remove { } }
        public event MouseButtonEventHandler MouseLeftButtonDown { add { } remove { } }
        public event MouseButtonEventHandler MouseLeftButtonUp { add { } remove { } }
    }

    public abstract class FrameworkElement : UIElement
    {
        protected FrameworkElement() { }
        public Cursor Cursor { get { throw null; } set { } }
    }

    public class Application
    {
        public Application() { }
        public event StartupEventHandler Startup { add { } remove { } }
        public UIElement RootVisual { get { throw null; } set { } }
    }

    public delegate void StartupEventHandler(object sender, StartupEventArgs e);

    public sealed class StartupEventArgs : EventArgs
    {
        internal StartupEventArgs() { }
    }

    public class RoutedEventArgs : EventArgs
    {
        public RoutedEventArgs() { }
    }

    public static class Clipboard
    {
        public static void SetText(string text) { }
        public static string GetText() { throw null; }
    }
}

namespace System.Windows.Controls
{
    using System.Windows.Media;

    public abstract class Panel : FrameworkElement
    {
        protected Panel() { }
        public Brush Background { get { throw null; } set { } }
    }

    public class Grid : Panel
    {
        public Grid() { }
    }
}

namespace System.Windows.Media
{
    public abstract class Brush : DependencyObject
    {
        internal Brush() { }
    }

    public sealed class SolidColorBrush : Brush
    {
        public SolidColorBrush(Color color) { }
    }

    public struct Color { }

    public sealed class Colors
    {
        public static Color Transparent { get { throw null; } }
    }
}

namespace System.Windows.Input
{
    public sealed class Cursor
    {
        internal Cursor() { }
    }

    public static class Cursors
    {
        public static Cursor Hand { get { throw null; } }
    }

    public delegate void MouseEventHandler(object sender, MouseEventArgs e);
    public delegate void MouseButtonEventHandler(object sender, MouseButtonEventArgs e);

    public class MouseEventArgs : RoutedEventArgs
    {
        internal MouseEventArgs() { }
    }

    public sealed class MouseButtonEventArgs : MouseEventArgs
    {
        internal MouseButtonEventArgs() { }
    }
}
