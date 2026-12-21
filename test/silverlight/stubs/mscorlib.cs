// Reference stub of Silverlight's mscorlib 2.0.5.0: the core types the compiler and ILVerify
// need, and the members WebClipboardKit.dll references, declared as Silverlight declares them
// (Microsoft's Silverlight docs; Mono's 2.1 profile corlib). Bodies are never run.
[assembly: System.Reflection.AssemblyVersion("2.0.5.0")]

namespace System
{
    public class Object
    {
        public Object() { }
        public virtual string ToString() { throw null; }
    }

    public abstract class ValueType { }
    public abstract class Enum : ValueType { }
    public struct Void { }
    public struct Boolean { }
    public struct Char { }
    public struct Byte { }
    public struct Int16 { }
    public struct Int32 { }
    public struct Int64 { }
    public struct IntPtr { }
    public struct UIntPtr { }
    public struct Single { }
    public struct Double { }
    public struct RuntimeTypeHandle { }
    public struct RuntimeFieldHandle { }
    public struct RuntimeMethodHandle { }
    public abstract class Array { }
    public abstract class Delegate { }
    public abstract class MulticastDelegate : Delegate { }
    public interface IAsyncResult { }
    public delegate void AsyncCallback(IAsyncResult ar);
    public abstract class Attribute { }

    public enum AttributeTargets { All = 0x7fff }

    public sealed class AttributeUsageAttribute : Attribute
    {
        public AttributeUsageAttribute(AttributeTargets validOn) { }
        public bool AllowMultiple { get { throw null; } set { } }
        public bool Inherited { get { throw null; } set { } }
    }

    public sealed class ParamArrayAttribute : Attribute
    {
        public ParamArrayAttribute() { }
    }

    public sealed class String
    {
        public static bool IsNullOrEmpty(string value) { throw null; }
        public static bool operator ==(string a, string b) { throw null; }
        public static bool operator !=(string a, string b) { throw null; }
    }

    public class EventArgs
    {
        public EventArgs() { }
    }

    public class Exception
    {
        public Exception() { }
        public virtual string Message { get { throw null; } }
    }

    public sealed class Version
    {
        public override string ToString() { throw null; }
    }

    public static class Environment
    {
        public static Version Version { get { throw null; } }
    }
}

namespace System.Reflection
{
    public sealed class AssemblyVersionAttribute : Attribute
    {
        public AssemblyVersionAttribute(string version) { }
    }
}

namespace System.Runtime.CompilerServices
{
    public sealed class RuntimeCompatibilityAttribute : Attribute
    {
        public RuntimeCompatibilityAttribute() { }
        public bool WrapNonExceptionThrows { get { throw null; } set { } }
    }
}
