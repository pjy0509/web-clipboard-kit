// WebClipboardKit.dll: the Silverlight 4 side of the plugin bridge (utils/plugins/bridge.ts), written as
// metadata and IL. Its C# equivalent:
//
//   public class App : Application {
//     string id;
//     public App() { Startup += OnStartup; }
//     void OnStartup(object sender, StartupEventArgs e) {
//       Grid root = new Grid();
//       root.Background = new SolidColorBrush(Colors.Transparent);
//       root.Cursor = Cursors.Hand;
//       root.MouseEnter += OnMouseEnter; ... MouseLeftButtonUp += OnMouseLeftButtonUp;
//       RootVisual = root;
//       try { id = HtmlPage.Plugin.Id; } catch (Exception) {}
//       Call(new object[] {"ready", id, Environment.Version.ToString(), "text"});
//     }
//     void OnMouseEnter(object s, MouseEventArgs e) { Call(new object[] {"mouseover", id}); }  // mouseout, mousedown alike
//     void OnMouseLeftButtonUp(object s, MouseButtonEventArgs e) {
//       Call(new object[] {"mouseup", id});
//       string action = Call(new object[] {"click", id}) as string;
//       if (action == "copy") Copy(); else if (action == "paste") Paste();
//     }
//     void Copy() {
//       string text = Call(new object[] {"text", id}) as string; bool ok = false; string error = "empty";
//       if (text != null)
//         try { Clipboard.SetText(text); ok = true; error = ""; } catch (Exception x) { error = x.Message; ok = false; }
//       Call(new object[] {"copied", id, ok, error});
//     }
//     void Paste() {
//       string text = null; bool ok; string error;
//       try { text = Clipboard.GetText(); ok = true; error = ""; } catch (Exception x) { error = x.Message; ok = false; }
//       Call(new object[] {"pasted", id, ok, text, error});
//     }
//     object Call(object[] args) {
//       if (string.IsNullOrEmpty(id)) return null;
//       try { return HtmlPage.Window.Invoke("__webClipboardKit", args); } catch (Exception) { return null; }
//     }
//   }
import {createHash} from 'node:crypto';
import {Bytes, utf8} from './bytes.mjs';
import {IL, method} from './il.mjs';
import {Metadata, Table, Type, fieldSignature, localsSignature, methodSignature, ref} from './metadata.mjs';
import {CODE_RVA, writeImage} from './pe.mjs';

export const ASSEMBLY_NAME = 'WebClipboardKit';
export const ENTRY_POINT_TYPE = 'WebClipboardKit.App';
export const RUNTIME_VERSION = '4.0.50401.0';

// The metadata version string of Microsoft's own Silverlight 4 assemblies.
const METADATA_VERSION = 'v2.0.50727';

// Silverlight's platform assemblies are 2.0.5.0, signed with the key in Mono's
// mcs/class/silverlight.pub, whose token is 7cec85d7bea7798e.
const PLATFORM_VERSION = [2, 0, 5, 0];
const PLATFORM_TOKEN = Uint8Array.from([0x7c, 0xec, 0x85, 0xd7, 0xbe, 0xa7, 0x79, 0x8e]);

const JS_FUNCTION = '__webClipboardKit';

// II.23.1.10 method attributes, II.23.1.15 type attributes, II.23.1.5 field attributes.
const PRIVATE_METHOD = 0x0001 | 0x0080; // Private | HideBySig
const PUBLIC_CONSTRUCTOR = 0x0006 | 0x0080 | 0x0800 | 0x1000; // Public | HideBySig | SpecialName | RTSpecialName
const PUBLIC_CLASS = 0x00000001 | 0x00100000; // Public | BeforeFieldInit
const PRIVATE_FIELD = 0x0001;

const token = (table, row) => ((table << 24) | row) >>> 0;

export function buildAssembly() {
    const md = new Metadata();

    md.add(Table.Module, [0, md.string(ASSEMBLY_NAME + '.dll'), md.guid(new Uint8Array(16)), 0, 0]);

    const assemblyRef = (name) => ref(Table.AssemblyRef, md.add(Table.AssemblyRef,
        [...PLATFORM_VERSION, 0, md.blob(PLATFORM_TOKEN), md.string(name), 0, 0]));
    const mscorlib = assemblyRef('mscorlib');
    const windows = assemblyRef('System.Windows');
    const browser = assemblyRef('System.Windows.Browser');

    const typeRef = (scope, namespace, name) =>
        ref(Table.TypeRef, md.add(Table.TypeRef, [scope, md.string(name), md.string(namespace)]));
    const typeToken = (type) => token(type.table, type.row);

    const System = {
        Object: typeRef(mscorlib, 'System', 'Object'),
        String: typeRef(mscorlib, 'System', 'String'),
        Boolean: typeRef(mscorlib, 'System', 'Boolean'),
        Exception: typeRef(mscorlib, 'System', 'Exception'),
        Environment: typeRef(mscorlib, 'System', 'Environment'),
        Version: typeRef(mscorlib, 'System', 'Version'),
        RuntimeCompatibilityAttribute: typeRef(mscorlib, 'System.Runtime.CompilerServices', 'RuntimeCompatibilityAttribute'),
    };
    const Windows = {
        Application: typeRef(windows, 'System.Windows', 'Application'),
        StartupEventHandler: typeRef(windows, 'System.Windows', 'StartupEventHandler'),
        StartupEventArgs: typeRef(windows, 'System.Windows', 'StartupEventArgs'),
        UIElement: typeRef(windows, 'System.Windows', 'UIElement'),
        FrameworkElement: typeRef(windows, 'System.Windows', 'FrameworkElement'),
        Clipboard: typeRef(windows, 'System.Windows', 'Clipboard'),
        Panel: typeRef(windows, 'System.Windows.Controls', 'Panel'),
        Grid: typeRef(windows, 'System.Windows.Controls', 'Grid'),
        Brush: typeRef(windows, 'System.Windows.Media', 'Brush'),
        SolidColorBrush: typeRef(windows, 'System.Windows.Media', 'SolidColorBrush'),
        Color: typeRef(windows, 'System.Windows.Media', 'Color'),
        Colors: typeRef(windows, 'System.Windows.Media', 'Colors'),
        Cursor: typeRef(windows, 'System.Windows.Input', 'Cursor'),
        Cursors: typeRef(windows, 'System.Windows.Input', 'Cursors'),
        MouseEventHandler: typeRef(windows, 'System.Windows.Input', 'MouseEventHandler'),
        MouseEventArgs: typeRef(windows, 'System.Windows.Input', 'MouseEventArgs'),
        MouseButtonEventHandler: typeRef(windows, 'System.Windows.Input', 'MouseButtonEventHandler'),
        MouseButtonEventArgs: typeRef(windows, 'System.Windows.Input', 'MouseButtonEventArgs'),
    };
    const Browser = {
        HtmlPage: typeRef(browser, 'System.Windows.Browser', 'HtmlPage'),
        HtmlWindow: typeRef(browser, 'System.Windows.Browser', 'HtmlWindow'),
        HtmlElement: typeRef(browser, 'System.Windows.Browser', 'HtmlElement'),
        ScriptObject: typeRef(browser, 'System.Windows.Browser', 'ScriptObject'),
    };

    // A MemberRef to a method of the platform; its declaring type and signature as Silverlight declares them.
    const memberRef = (parent, name, {instance, returns, parameters}) => method(
        token(Table.MemberRef, md.add(Table.MemberRef,
            [parent, md.string(name), md.blob(methodSignature({instance, returns, parameters}))])),
        {instance, parameters: parameters.length, returns: returns !== Type.void});
    const instance = (parent, name, returns, ...parameters) => memberRef(parent, name, {instance: true, returns, parameters});
    const shared = (parent, name, returns, ...parameters) => memberRef(parent, name, {instance: false, returns, parameters});
    const cls = Type.class;
    const handlerConstructor = (delegate) => instance(delegate, '.ctor', Type.void, Type.object, Type.nativeInt);

    const Api = {
        ApplicationConstructor: instance(Windows.Application, '.ctor', Type.void),
        AddStartup: instance(Windows.Application, 'add_Startup', Type.void, cls(Windows.StartupEventHandler)),
        SetRootVisual: instance(Windows.Application, 'set_RootVisual', Type.void, cls(Windows.UIElement)),
        StartupEventHandler: handlerConstructor(Windows.StartupEventHandler),
        GridConstructor: instance(Windows.Grid, '.ctor', Type.void),
        GetTransparent: shared(Windows.Colors, 'get_Transparent', Type.valueType(Windows.Color)),
        SolidColorBrushConstructor: instance(Windows.SolidColorBrush, '.ctor', Type.void, Type.valueType(Windows.Color)),
        SetBackground: instance(Windows.Panel, 'set_Background', Type.void, cls(Windows.Brush)),
        GetHand: shared(Windows.Cursors, 'get_Hand', cls(Windows.Cursor)),
        SetCursor: instance(Windows.FrameworkElement, 'set_Cursor', Type.void, cls(Windows.Cursor)),
        MouseEventHandler: handlerConstructor(Windows.MouseEventHandler),
        MouseButtonEventHandler: handlerConstructor(Windows.MouseButtonEventHandler),
        AddMouseEnter: instance(Windows.UIElement, 'add_MouseEnter', Type.void, cls(Windows.MouseEventHandler)),
        AddMouseLeave: instance(Windows.UIElement, 'add_MouseLeave', Type.void, cls(Windows.MouseEventHandler)),
        AddMouseLeftButtonDown: instance(Windows.UIElement, 'add_MouseLeftButtonDown', Type.void, cls(Windows.MouseButtonEventHandler)),
        AddMouseLeftButtonUp: instance(Windows.UIElement, 'add_MouseLeftButtonUp', Type.void, cls(Windows.MouseButtonEventHandler)),
        SetText: shared(Windows.Clipboard, 'SetText', Type.void, Type.string),
        GetText: shared(Windows.Clipboard, 'GetText', Type.string),
        GetWindow: shared(Browser.HtmlPage, 'get_Window', cls(Browser.HtmlWindow)),
        GetPlugin: shared(Browser.HtmlPage, 'get_Plugin', cls(Browser.HtmlElement)),
        GetId: instance(Browser.HtmlElement, 'get_Id', Type.string),
        Invoke: instance(Browser.ScriptObject, 'Invoke', Type.object, Type.string, Type.array(Type.object)),
        GetVersion: shared(System.Environment, 'get_Version', cls(System.Version)),
        ToString: instance(System.Object, 'ToString', Type.string),
        GetMessage: instance(System.Exception, 'get_Message', Type.string),
        StringEquals: shared(System.String, 'op_Equality', Type.bool, Type.string, Type.string),
        IsNullOrEmpty: shared(System.String, 'IsNullOrEmpty', Type.bool, Type.string),
        RuntimeCompatibility: instance(System.RuntimeCompatibilityAttribute, '.ctor', Type.void),
    };

    // The type's own methods, in MethodDef order, so their tokens are known before any body.
    const declared = [
        {name: '.ctor', flags: PUBLIC_CONSTRUCTOR, returns: Type.void, parameters: []},
        {name: 'OnStartup', handler: Windows.StartupEventArgs},
        {name: 'OnMouseEnter', handler: Windows.MouseEventArgs},
        {name: 'OnMouseLeave', handler: Windows.MouseEventArgs},
        {name: 'OnMouseLeftButtonDown', handler: Windows.MouseButtonEventArgs},
        {name: 'OnMouseLeftButtonUp', handler: Windows.MouseButtonEventArgs},
        {name: 'Copy', returns: Type.void, parameters: []},
        {name: 'Paste', returns: Type.void, parameters: []},
        {name: 'Call', returns: Type.object, parameters: [['args', Type.array(Type.object)]]},
    ].map((m, i) => {
        const shape = m.handler
            ? {flags: PRIVATE_METHOD, returns: Type.void, parameters: [['sender', Type.object], ['e', cls(m.handler)]]}
            : {flags: PRIVATE_METHOD, ...m};
        return {...shape, name: m.name, operand: method(token(Table.MethodDef, i + 1),
            {instance: true, parameters: shape.parameters.length, returns: shape.returns !== Type.void})};
    });
    const own = Object.fromEntries(declared.map((m) => [m.name, m.operand]));
    const idField = token(Table.Field, 1);

    const locals = new Map();
    const localsToken = (...types) => {
        const blob = md.blob(localsSignature(types));
        if (!locals.has(blob)) locals.set(blob, token(Table.StandAloneSig, md.add(Table.StandAloneSig, [blob])));
        return locals.get(blob);
    };

    const ldc = (n) => 'ldc.i4.' + n;
    // Leaves Call(new object[] {event, id, ...values}) on the stack.
    const callPage = (il, event, ...values) => {
        il.emit('ldarg.0').emit(ldc(2 + values.length)).emit('newarr', typeToken(System.Object));
        const items = [
            () => il.emit('ldstr', md.userString(event)),
            () => il.emit('ldarg.0').emit('ldfld', idField),
            ...values,
        ];
        items.forEach((push, i) => {
            il.emit('dup').emit(ldc(i));
            push();
            il.emit('stelem.ref');
        });
        il.emit('call', own.Call);
    };
    const code = new Bytes();
    const bodies = new Map();
    const body = (name, returns, build, localsOf = 0) => {
        const il = new IL({returns});
        build(il);
        bodies.set(name, CODE_RVA + il.writeTo(code, localsOf));
    };
    const catchException = typeToken(System.Exception);
    const boxedOk = (il) => () => il.emit('ldloc.1').emit('box', typeToken(System.Boolean));

    body('.ctor', false, (il) => {
        il.emit('ldarg.0').emit('call', Api.ApplicationConstructor);
        il.emit('ldarg.0').emit('ldarg.0').emit('ldftn', own.OnStartup).emit('newobj', Api.StartupEventHandler);
        il.emit('callvirt', Api.AddStartup);
        il.emit('ret');
    });

    body('OnStartup', false, (il) => {
        il.emit('newobj', Api.GridConstructor).emit('stloc.0');
        il.emit('ldloc.0').emit('call', Api.GetTransparent).emit('newobj', Api.SolidColorBrushConstructor);
        il.emit('callvirt', Api.SetBackground);
        il.emit('ldloc.0').emit('call', Api.GetHand).emit('callvirt', Api.SetCursor);
        for (const [handler, delegate, add] of [
            [own.OnMouseEnter, Api.MouseEventHandler, Api.AddMouseEnter],
            [own.OnMouseLeave, Api.MouseEventHandler, Api.AddMouseLeave],
            [own.OnMouseLeftButtonDown, Api.MouseButtonEventHandler, Api.AddMouseLeftButtonDown],
            [own.OnMouseLeftButtonUp, Api.MouseButtonEventHandler, Api.AddMouseLeftButtonUp],
        ]) il.emit('ldloc.0').emit('ldarg.0').emit('ldftn', handler).emit('newobj', delegate).emit('callvirt', add);
        il.emit('ldarg.0').emit('ldloc.0').emit('callvirt', Api.SetRootVisual);
        // HtmlPage throws where the page disabled the HTML bridge; the id then stays null.
        il.protect(
            () => il.emit('ldarg.0').emit('call', Api.GetPlugin).emit('callvirt', Api.GetId).emit('stfld', idField),
            catchException,
            () => il.emit('pop'),
        );
        callPage(il, 'ready',
            () => il.emit('call', Api.GetVersion).emit('callvirt', Api.ToString),
            () => il.emit('ldstr', md.userString('text')));
        il.emit('pop').emit('ret');
    }, localsToken(cls(Windows.Grid)));

    for (const [name, event] of [['OnMouseEnter', 'mouseover'], ['OnMouseLeave', 'mouseout'], ['OnMouseLeftButtonDown', 'mousedown']]) {
        body(name, false, (il) => {
            callPage(il, event);
            il.emit('pop').emit('ret');
        });
    }

    body('OnMouseLeftButtonUp', false, (il) => {
        const notCopy = il.label();
        const end = il.label();
        callPage(il, 'mouseup');
        il.emit('pop');
        callPage(il, 'click');
        il.emit('isinst', typeToken(System.String)).emit('stloc.0');
        il.emit('ldloc.0').emit('ldstr', md.userString('copy')).emit('call', Api.StringEquals).emit('brfalse.s', notCopy);
        il.emit('ldarg.0').emit('call', own.Copy).emit('ret');
        il.mark(notCopy);
        il.emit('ldloc.0').emit('ldstr', md.userString('paste')).emit('call', Api.StringEquals).emit('brfalse.s', end);
        il.emit('ldarg.0').emit('call', own.Paste);
        il.mark(end);
        il.emit('ret');
    }, localsToken(Type.string));

    // Locals of Copy and Paste: 0 text, 1 ok, 2 error. A refused clipboard throws
    // SecurityException, which becomes ok = false and its message.
    const textOkError = localsToken(Type.string, Type.bool, Type.string);
    const failed = (il) => il.emit('callvirt', Api.GetMessage).emit('stloc.2').emit('ldc.i4.0').emit('stloc.1');
    const succeeded = (il) => il.emit('ldc.i4.1').emit('stloc.1').emit('ldstr', md.userString('')).emit('stloc.2');

    // No text to write is reported as the Flash movie reports it: copied(false, "empty").
    body('Copy', false, (il) => {
        const report = il.label();
        callPage(il, 'text');
        il.emit('isinst', typeToken(System.String)).emit('stloc.0');
        il.emit('ldc.i4.0').emit('stloc.1').emit('ldstr', md.userString('empty')).emit('stloc.2');
        il.emit('ldloc.0').emit('brfalse.s', report);
        il.protect(() => {
            il.emit('ldloc.0').emit('call', Api.SetText);
            succeeded(il);
        }, catchException, () => failed(il));
        il.mark(report);
        callPage(il, 'copied', boxedOk(il), () => il.emit('ldloc.2'));
        il.emit('pop').emit('ret');
    }, textOkError);

    body('Paste', false, (il) => {
        il.protect(() => {
            il.emit('call', Api.GetText).emit('stloc.0');
            succeeded(il);
        }, catchException, () => failed(il));
        callPage(il, 'pasted', boxedOk(il), () => il.emit('ldloc.0'), () => il.emit('ldloc.2'));
        il.emit('pop').emit('ret');
    }, textOkError);

    body('Call', true, (il) => {
        const invoke = il.label();
        il.emit('ldarg.0').emit('ldfld', idField).emit('call', Api.IsNullOrEmpty).emit('brfalse.s', invoke);
        il.emit('ldnull').emit('ret');
        il.mark(invoke);
        il.protect(() => {
            il.emit('call', Api.GetWindow).emit('ldstr', md.userString(JS_FUNCTION)).emit('ldarg.1');
            il.emit('callvirt', Api.Invoke).emit('stloc.0');
        }, catchException, () => il.emit('pop'));
        il.emit('ldloc.0').emit('ret');
    }, localsToken(Type.object));

    // TypeDefs: <Module> (II.10.8), then the application class.
    md.add(Table.TypeDef, [0, md.string('<Module>'), 0, null, 1, 1]);
    md.add(Table.TypeDef, [PUBLIC_CLASS, md.string('App'), md.string(ASSEMBLY_NAME), Windows.Application, 1, 1]);
    md.add(Table.Field, [PRIVATE_FIELD, md.string('id'), md.blob(fieldSignature(Type.string))]);
    for (const m of declared) {
        const firstParam = md.count(Table.Param) + 1;
        m.parameters.forEach(([name], i) => md.add(Table.Param, [0, i + 1, md.string(name)]));
        md.add(Table.MethodDef, [bodies.get(m.name), 0, m.flags, md.string(m.name),
            md.blob(methodSignature({instance: true, returns: m.returns, parameters: m.parameters.map(([, type]) => type)})),
            firstParam]);
    }

    // II.21: catch (Exception) catches every throw, as in C#.
    const assembly = ref(Table.Assembly, md.add(Table.Assembly,
        [0x8004, 1, 0, 0, 0, 0, 0, md.string(ASSEMBLY_NAME), 0]));
    const wrap = new Bytes().u16(0x0001).u16(1).u8(0x54).u8(0x02);
    const property = utf8('WrapNonExceptionThrows');
    wrap.compressed(property.length).bytes(property).u8(1);
    const rowOf = (operand) => operand.token & 0xffffff;
    md.add(Table.CustomAttribute, [assembly, ref(Table.MemberRef, rowOf(Api.RuntimeCompatibility)), md.blob(wrap.toBytes())]);

    const metadata = md.serialize(METADATA_VERSION);
    const image = writeImage({code: code.toBytes(), metadata: metadata.bytes, guidOffset: metadata.guidOffset});

    // Deterministic identity, as Roslyn's /deterministic: the MVID and timestamp come from a
    // hash of the image written with both zero.
    const hash = createHash('sha256').update(image.bytes).digest();
    const mvid = Uint8Array.from(hash.subarray(0, 16));
    mvid[7] = (mvid[7] & 0x0f) | 0x40;
    mvid[8] = (mvid[8] & 0x3f) | 0x80;
    image.bytes.set(mvid, image.guidFileOffset);
    new DataView(image.bytes.buffer).setUint32(image.timestampOffset, (hash.readUInt32LE(16) | 0x80000000) >>> 0, true);
    return image.bytes;
}

// AppManifest.xaml as Visual Studio writes it for a one-assembly package (Silverlight docs,
// "Application Structure"; the Deployment element in its own XML namespace).
export function appManifest() {
    return '<Deployment xmlns="http://schemas.microsoft.com/client/2007/deployment"' +
        ' xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"' +
        ` EntryPointAssembly="${ASSEMBLY_NAME}" EntryPointType="${ENTRY_POINT_TYPE}" RuntimeVersion="${RUNTIME_VERSION}">\r\n` +
        '  <Deployment.Parts>\r\n' +
        `    <AssemblyPart x:Name="${ASSEMBLY_NAME}" Source="${ASSEMBLY_NAME}.dll" />\r\n` +
        '  </Deployment.Parts>\r\n' +
        '</Deployment>';
}
