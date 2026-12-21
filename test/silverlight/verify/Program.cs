// Checks WebClipboardKit.dll and its AppManifest.xaml with readers that share no code with the
// generator: System.Reflection.Metadata for the image, every table row and every IL body; the
// Silverlight stub assemblies for each reference; MetadataLoadContext for the type system.
// Usage: Verify <WebClipboardKit.dll> <AppManifest.xaml> <stub folder>
using System.Collections.Immutable;
using System.Reflection;
using System.Reflection.Emit;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using System.Security.Cryptography;
using System.Xml.Linq;

if (args.Length != 3)
{
    Console.Error.WriteLine("usage: Verify <WebClipboardKit.dll> <AppManifest.xaml> <stub folder>");
    return 2;
}

var report = new Report();
var dllPath = Path.GetFullPath(args[0]);
var stubPaths = Directory.GetFiles(Path.GetFullPath(args[2]), "*.dll");

var manifest = Manifest.Check(report, args[1], Path.GetFileName(dllPath));

using var pe = new PEReader(ImmutableArray.Create(File.ReadAllBytes(dllPath)));
Image.Check(report, pe);
var md = pe.GetMetadataReader();
Tables.Check(report, pe, md, manifest);

var stubs = stubPaths.ToDictionary(
    path => Path.GetFileNameWithoutExtension(path),
    path => new PEReader(ImmutableArray.Create(File.ReadAllBytes(path))).GetMetadataReader());
References.Check(report, md, stubs);
TypeSystem.Check(report, md, dllPath, stubPaths, manifest);
Bodies.Check(report, pe, md);

Console.WriteLine(report.Failures == 0 ? $"OK: {report.Passed} checks passed" : $"FAILED: {report.Failures} of {report.Passed + report.Failures} checks");
return report.Failures == 0 ? 0 : 1;

sealed class Report
{
    public int Passed, Failures;

    public void Section(string name) => Console.WriteLine($"== {name}");

    public void That(bool condition, string what)
    {
        if (condition) Passed++;
        else
        {
            Failures++;
            Console.WriteLine($"  FAIL {what}");
        }
    }

    public void Note(string text) => Console.WriteLine($"  {text}");

    public void Run(string what, Action action)
    {
        try
        {
            action();
            Passed++;
        }
        catch (Exception e)
        {
            Failures++;
            Console.WriteLine($"  FAIL {what}: {e.GetType().Name}: {e.Message}");
        }
    }
}

record EntryPoint(string Assembly, string Type);

static class Manifest
{
    static readonly XNamespace Deployment = "http://schemas.microsoft.com/client/2007/deployment";
    static readonly XNamespace Xaml = "http://schemas.microsoft.com/winfx/2006/xaml";

    // The XAP's AppManifest.xaml, read as XML.
    public static EntryPoint Check(Report report, string path, string dllName)
    {
        report.Section("AppManifest.xaml");
        var root = XDocument.Load(path).Root!;
        report.That(root.Name == Deployment + "Deployment", "root is <Deployment> in the deployment namespace");
        var assembly = (string?)root.Attribute("EntryPointAssembly") ?? "";
        var type = (string?)root.Attribute("EntryPointType") ?? "";
        report.That(assembly == "WebClipboardKit", "EntryPointAssembly is WebClipboardKit");
        report.That(type == "WebClipboardKit.App", "EntryPointType is WebClipboardKit.App");
        report.That((string?)root.Attribute("RuntimeVersion") == "4.0.50401.0", "RuntimeVersion is 4.0.50401.0");
        var parts = root.Elements().ToList();
        report.That(parts.Count == 1 && parts[0].Name == Deployment + "Deployment.Parts", "one <Deployment.Parts>");
        var assemblyParts = parts.SelectMany(p => p.Elements()).ToList();
        report.That(assemblyParts.Count == 1 && assemblyParts[0].Name == Deployment + "AssemblyPart", "one <AssemblyPart>");
        var part = assemblyParts.FirstOrDefault();
        report.That((string?)part?.Attribute(Xaml + "Name") == assembly, "AssemblyPart x:Name is the entry point assembly");
        report.That((string?)part?.Attribute("Source") == dllName, $"AssemblyPart Source is {dllName}");
        return new EntryPoint(assembly, type);
    }
}

static class Image
{
    // II.25: headers, the mscoree import, the entry stub and its relocation, read by hand.
    public static void Check(Report report, PEReader pe)
    {
        report.Section("PE image");
        var headers = pe.PEHeaders;
        var optional = headers.PEHeader!;
        report.That(headers.IsDll && headers.CoffHeader.Machine == Machine.I386 && optional.Magic == PEMagic.PE32, "PE32 DLL, machine I386");
        report.That(string.Join(",", headers.SectionHeaders.Select(s => s.Name)) == ".text,.reloc", "sections .text and .reloc");
        var cor = headers.CorHeader!;
        report.That(cor.MajorRuntimeVersion == 2 && cor.MinorRuntimeVersion == 5, "CLI header runtime 2.5");
        report.That(cor.Flags == CorFlags.ILOnly, "CLI flags ILONLY alone: any CPU, not strong-named");
        report.That(cor.EntryPointTokenOrRelativeVirtualAddress == 0, "no managed entry point (a library)");
        report.That(pe.GetMetadataReader().MetadataVersion == "v2.0.50727", "metadata version v2.0.50727");

        var import = Reader(pe, optional.ImportTableDirectory.RelativeVirtualAddress);
        int lookup = import.ReadInt32(), stamp = import.ReadInt32(), chain = import.ReadInt32(), name = import.ReadInt32(), first = import.ReadInt32();
        report.That(stamp == 0 && chain == 0, "import descriptor has no timestamp or forwarder chain");
        report.That(Enumerable.Range(0, 5).All(_ => import.ReadInt32() == 0), "import directory ends with a null descriptor");
        report.That(Ascii(pe, name) == "mscoree.dll", "imports mscoree.dll");
        var lookupReader = Reader(pe, lookup);
        int hintName = lookupReader.ReadInt32();
        report.That(lookupReader.ReadInt32() == 0, "one lookup entry");
        report.That(Reader(pe, hintName).ReadUInt16() == 0 && Ascii(pe, hintName + 2) == "_CorDllMain", "imports _CorDllMain");
        report.That(first == optional.ImportAddressTableDirectory.RelativeVirtualAddress, "first thunk is the IAT directory");
        var iat = Reader(pe, first);
        report.That(iat.ReadInt32() == hintName && iat.ReadInt32() == 0, "IAT holds the _CorDllMain hint/name entry");

        var stub = Reader(pe, optional.AddressOfEntryPoint);
        report.That(stub.ReadByte() == 0xff && stub.ReadByte() == 0x25 && stub.ReadUInt32() == (ulong)optional.ImageBase + (uint)first,
            "entry point is jmp [IAT]");
        var reloc = Reader(pe, optional.BaseRelocationTableDirectory.RelativeVirtualAddress);
        int page = reloc.ReadInt32(), size = reloc.ReadInt32();
        ushort entry = reloc.ReadUInt16(), padding = reloc.ReadUInt16();
        report.That(size == 12 && optional.BaseRelocationTableDirectory.Size == 12, "one relocation block of 12 bytes");
        report.That(entry >> 12 == 3 && page + (entry & 0xfff) == optional.AddressOfEntryPoint + 2 && padding == 0,
            "HIGHLOW relocation of the stub's address");
    }

    static BlobReader Reader(PEReader pe, int rva)
    {
        var block = pe.GetSectionData(rva);
        if (block.Length == 0) throw new BadImageFormatException($"RVA 0x{rva:X} is outside every section");
        return block.GetReader();
    }

    static string Ascii(PEReader pe, int rva)
    {
        var reader = Reader(pe, rva);
        var text = new System.Text.StringBuilder();
        for (byte b; (b = reader.ReadByte()) != 0;) text.Append((char)b);
        return text.ToString();
    }
}

static class Tables
{
    static readonly TableIndex[] Expected =
    [
        TableIndex.Module, TableIndex.TypeRef, TableIndex.TypeDef, TableIndex.Field, TableIndex.MethodDef,
        TableIndex.Param, TableIndex.MemberRef, TableIndex.CustomAttribute, TableIndex.StandAloneSig,
        TableIndex.Assembly, TableIndex.AssemblyRef,
    ];

    // II.22: every row of every table, every column read and every signature decoded.
    public static void Check(Report report, PEReader pe, MetadataReader md, EntryPoint entry)
    {
        report.Section("Metadata tables");
        foreach (var table in Enum.GetValues<TableIndex>().Distinct())
            if (md.GetTableRowCount(table) > 0 && !Expected.Contains(table))
                report.That(false, $"unexpected table {table}");
        var names = new Names(md);

        report.Run("Module row", () =>
        {
            var module = md.GetModuleDefinition();
            Require(md.GetString(module.Name) == entry.Assembly + ".dll", "module name");
            Require(module.Generation == 0 && module.GenerationId.IsNil && module.BaseGenerationId.IsNil, "no edit-and-continue ids");
            Require(md.GetGuid(module.Mvid) != Guid.Empty, "an MVID");
        });
        report.Run("Assembly row", () =>
        {
            var assembly = md.GetAssemblyDefinition();
            Require(md.GetString(assembly.Name) == entry.Assembly, "assembly name is the manifest's entry point assembly");
            Require(assembly.PublicKey.IsNil && assembly.Culture.IsNil, "no public key, neutral culture");
        });
        foreach (var handle in md.AssemblyReferences)
            report.Run($"AssemblyRef {names.Of(handle)}", () =>
            {
                var reference = md.GetAssemblyReference(handle);
                Require(md.GetBlobBytes(reference.PublicKeyOrToken).Length == 8, "a public key token");
                Require(reference.Culture.IsNil && reference.HashValue.IsNil, "neutral culture, no hash");
            });
        foreach (var handle in md.TypeReferences)
            report.Run($"TypeRef {names.Of(handle)}", () =>
            {
                var type = md.GetTypeReference(handle);
                Require(type.ResolutionScope.Kind == HandleKind.AssemblyReference, "scoped to an AssemblyRef");
                md.GetAssemblyReference((AssemblyReferenceHandle)type.ResolutionScope);
                Require(md.GetString(type.Name).Length > 0, "a name");
            });

        var owners = new Dictionary<MethodDefinitionHandle, TypeDefinitionHandle>();
        var fieldOwners = new Dictionary<FieldDefinitionHandle, TypeDefinitionHandle>();
        var first = true;
        foreach (var handle in md.TypeDefinitions)
        {
            var type = md.GetTypeDefinition(handle);
            report.Run($"TypeDef {names.Of(handle)}", () =>
            {
                if (first) Require(md.GetString(type.Name) == "<Module>" && type.BaseType.IsNil, "row 1 is <Module>");
                else Require(type.BaseType.Kind == HandleKind.TypeReference, "extends a referenced type");
                foreach (var method in type.GetMethods()) Require(owners.TryAdd(method, handle), "each method in one type");
                foreach (var field in type.GetFields()) Require(fieldOwners.TryAdd(field, handle), "each field in one type");
            });
            first = false;
        }
        report.That(owners.Count == md.MethodDefinitions.Count && fieldOwners.Count == md.FieldDefinitions.Count,
            "the method and field lists cover every row");
        report.That(md.TypeDefinitions.Any(h => names.Of(h) == entry.Type), $"entry point type {entry.Type} is defined");

        var text = new SignatureText(md.GetString(md.GetAssemblyDefinition().Name));
        foreach (var handle in md.FieldDefinitions)
            report.Run($"Field {md.GetString(md.GetFieldDefinition(handle).Name)}", () =>
                md.GetFieldDefinition(handle).DecodeSignature(text, null));
        foreach (var handle in md.MethodDefinitions)
        {
            var method = md.GetMethodDefinition(handle);
            report.Run($"MethodDef {names.Of(owners[handle])}::{md.GetString(method.Name)}", () =>
            {
                var signature = method.DecodeSignature(text, null);
                Require(signature.Header.Kind == SignatureKind.Method && signature.GenericParameterCount == 0, "a method signature");
                var sequence = 0;
                foreach (var p in method.GetParameters())
                {
                    var parameter = md.GetParameter(p);
                    Require(parameter.SequenceNumber == ++sequence && sequence <= signature.ParameterTypes.Length, "parameters in order");
                    Require(md.GetString(parameter.Name).Length > 0, "parameter names");
                }
                Require(method.RelativeVirtualAddress != 0, "a body");
                pe.GetMethodBody(method.RelativeVirtualAddress);
            });
        }
        foreach (var handle in md.MemberReferences)
            report.Run($"MemberRef {names.Of(handle)}", () =>
            {
                var member = md.GetMemberReference(handle);
                Require(member.GetKind() == MemberReferenceKind.Method && member.Parent.Kind == HandleKind.TypeReference, "a method of a referenced type");
                member.DecodeMethodSignature(text, null);
            });
        for (var row = 1; row <= md.GetTableRowCount(TableIndex.StandAloneSig); row++)
        {
            var handle = MetadataTokens.StandaloneSignatureHandle(row);
            report.Run($"StandAloneSig {row}", () =>
            {
                var signature = md.GetStandaloneSignature(handle);
                Require(signature.GetKind() == StandaloneSignatureKind.LocalVariables, "a locals signature");
                signature.DecodeLocalSignature(text, null);
            });
        }

        // II.22.10: CustomAttribute is sorted by its Parent's HasCustomAttribute coded index.
        var parents = md.CustomAttributes.Select(h => md.GetCustomAttribute(h).Parent).Select(HasCustomAttribute).ToList();
        report.That(parents.SequenceEqual(parents.Order()), "CustomAttribute rows sorted by parent");
        foreach (var handle in md.CustomAttributes)
            report.Run("CustomAttribute on the assembly", () =>
            {
                var attribute = md.GetCustomAttribute(handle);
                Require(attribute.Parent.Kind == HandleKind.AssemblyDefinition && attribute.Constructor.Kind == HandleKind.MemberReference, "an assembly attribute");
                var value = attribute.DecodeValue(text);
                Require(value.FixedArguments.Length == 0 && value.NamedArguments.Single() is { Kind: CustomAttributeNamedArgumentKind.Property, Name: "WrapNonExceptionThrows", Value: true },
                    "RuntimeCompatibility(WrapNonExceptionThrows = true)");
            });
    }

    // II.24.2.6 coded index HasCustomAttribute; the tables this image can hold.
    static int HasCustomAttribute(EntityHandle parent)
    {
        int tag = parent.Kind switch
        {
            HandleKind.MethodDefinition => 0, HandleKind.FieldDefinition => 1, HandleKind.TypeReference => 2,
            HandleKind.TypeDefinition => 3, HandleKind.Parameter => 4, HandleKind.MemberReference => 6,
            HandleKind.ModuleDefinition => 7, HandleKind.StandaloneSignature => 11, HandleKind.AssemblyDefinition => 14,
            HandleKind.AssemblyReference => 15,
            _ => throw new BadImageFormatException($"attribute on a {parent.Kind}"),
        };
        return (MetadataTokens.GetRowNumber(parent) << 5) | tag;
    }

    public static void Require(bool condition, string what)
    {
        if (!condition) throw new InvalidDataException(what);
    }
}

static class References
{
    // Each AssemblyRef against its stub's identity, and each TypeRef and MemberRef against the
    // stub's declaration: same declaring type, name, static or instance, and signature.
    public static void Check(Report report, MetadataReader md, Dictionary<string, MetadataReader> stubs)
    {
        report.Section("References against the Silverlight stubs");
        var names = new Names(md);
        var ours = new SignatureText(md.GetString(md.GetAssemblyDefinition().Name));
        foreach (var handle in md.AssemblyReferences)
            report.Run($"AssemblyRef {names.Of(handle)}", () =>
            {
                var reference = md.GetAssemblyReference(handle);
                var stub = stubs[md.GetString(reference.Name)];
                var definition = stub.GetAssemblyDefinition();
                var token = SHA1.HashData(stub.GetBlobBytes(definition.PublicKey))[^8..].Reverse().ToArray();
                Tables.Require(reference.Version == definition.Version && reference.Version == new Version(2, 0, 5, 0), "version 2.0.5.0");
                Tables.Require(md.GetBlobBytes(reference.PublicKeyOrToken).SequenceEqual(token), "token of the stub's public key");
                Tables.Require(Convert.ToHexStringLower(token) == "7cec85d7bea7798e", "Silverlight's token 7cec85d7bea7798e");
            });
        foreach (var handle in md.TypeReferences)
            report.Run($"TypeRef {names.Of(handle)} is a public type of its stub", () => Resolve(md, stubs, handle));
        foreach (var handle in md.MemberReferences)
        {
            var member = md.GetMemberReference(handle);
            var name = md.GetString(member.Name);
            report.Run($"MemberRef {names.Of(handle)}", () =>
            {
                var (stub, type) = Resolve(md, stubs, (TypeReferenceHandle)member.Parent);
                var signature = Render(member.DecodeMethodSignature(ours, null));
                var theirs = new SignatureText(stub.GetString(stub.GetAssemblyDefinition().Name));
                var matches = stub.GetTypeDefinition(type).GetMethods()
                    .Select(stub.GetMethodDefinition)
                    .Where(m => stub.GetString(m.Name) == name && Render(m.DecodeSignature(theirs, null)) == signature)
                    .ToList();
                Tables.Require(matches.Count == 1, $"one declaration of {name} {signature} in {names.Of(member.Parent)}");
                var attributes = matches[0].Attributes;
                Tables.Require((attributes & MethodAttributes.MemberAccessMask) == MethodAttributes.Public, "declared public");
                Tables.Require(((attributes & MethodAttributes.Static) != 0) == !member.DecodeMethodSignature(ours, null).Header.IsInstance, "static as referenced");
                report.Note($"{names.Of(member.Parent)}::{name} {signature}");
            });
        }
    }

    static (MetadataReader, TypeDefinitionHandle) Resolve(MetadataReader md, Dictionary<string, MetadataReader> stubs, TypeReferenceHandle handle)
    {
        var reference = md.GetTypeReference(handle);
        var scope = md.GetAssemblyReference((AssemblyReferenceHandle)reference.ResolutionScope);
        var stub = stubs[md.GetString(scope.Name)];
        var found = stub.TypeDefinitions.Where(h =>
        {
            var definition = stub.GetTypeDefinition(h);
            return stub.GetString(definition.Name) == md.GetString(reference.Name)
                && stub.GetString(definition.Namespace) == md.GetString(reference.Namespace);
        }).ToList();
        Tables.Require(found.Count == 1, "declared once");
        var attributes = stub.GetTypeDefinition(found[0]).Attributes;
        Tables.Require((attributes & TypeAttributes.VisibilityMask) == TypeAttributes.Public, "a public top-level type");
        return (stub, found[0]);
    }

    static string Render(MethodSignature<string> signature) =>
        (signature.Header.IsInstance ? "instance " : "") + signature.ReturnType + "(" + string.Join(", ", signature.ParameterTypes) + ")";
}

static class TypeSystem
{
    // MetadataLoadContext loads the app against the stubs and resolves each reference through
    // its own type system: by name, binding flags and parameter types.
    public static void Check(Report report, MetadataReader md, string dllPath, string[] stubPaths, EntryPoint entry)
    {
        report.Section("MetadataLoadContext");
        using var context = new MetadataLoadContext(new PathAssemblyResolver(stubPaths.Append(dllPath)), "mscorlib");
        var app = context.LoadFromAssemblyPath(dllPath);
        var type = app.GetType(entry.Type, throwOnError: false);
        report.That(type is not null, $"{entry.Type} loads");
        if (type is null) return;
        report.That(type.IsPublic && type.IsClass && !type.IsAbstract, "a public, concrete class");
        report.That(type.BaseType?.FullName == "System.Windows.Application" && type.BaseType.Assembly.GetName().Name == "System.Windows",
            "derives from System.Windows.Application of System.Windows");
        report.That(type.GetConstructor(Type.EmptyTypes) is { IsPublic: true }, "public parameterless constructor (Silverlight creates the entry type with it)");
        report.That(type.GetField("id", BindingFlags.Instance | BindingFlags.NonPublic)?.FieldType.FullName == "System.String", "field string id");

        var types = new LoadedTypes(context, app);
        var names = new Names(md);
        foreach (var handle in md.MemberReferences)
            report.Run($"{names.Of(handle)} resolves", () =>
            {
                var member = md.GetMemberReference(handle);
                var parent = types.GetTypeFromReference(md, (TypeReferenceHandle)member.Parent, 0);
                var signature = member.DecodeMethodSignature(types, null);
                var flags = BindingFlags.DeclaredOnly | BindingFlags.Public | (signature.Header.IsInstance ? BindingFlags.Instance : BindingFlags.Static);
                var parameters = signature.ParameterTypes.ToArray();
                var name = md.GetString(member.Name);
                if (name == ".ctor")
                    Tables.Require(parent.GetConstructor(flags, null, parameters, null) is not null && signature.ReturnType.FullName == "System.Void", "constructor found");
                else
                    Tables.Require(parent.GetMethod(name, flags, null, parameters, null)?.ReturnType == signature.ReturnType, "method found with the same return type");
            });

        var attribute = app.GetCustomAttributesData().SingleOrDefault();
        report.That(attribute?.AttributeType.FullName == "System.Runtime.CompilerServices.RuntimeCompatibilityAttribute"
            && attribute.NamedArguments.Single() is { MemberName: "WrapNonExceptionThrows", TypedValue.Value: true },
            "assembly carries RuntimeCompatibility(WrapNonExceptionThrows = true)");

        var all = BindingFlags.DeclaredOnly | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static;
        foreach (var method in type.GetConstructors(all).Cast<MethodBase>().Concat(type.GetMethods(all)))
            report.Run($"body of {method.Name}", () =>
            {
                var body = method.GetMethodBody() ?? throw new InvalidDataException("no body");
                var locals = body.LocalVariables.Select(l => l.LocalType.Name).ToList();
                Tables.Require(locals.Count == 0 || body.InitLocals, "localsinit with locals (verifiable code)");
                foreach (var clause in body.ExceptionHandlingClauses)
                    Tables.Require(clause.Flags == ExceptionHandlingClauseOptions.Clause && clause.CatchType?.FullName == "System.Exception", "catch (System.Exception)");
                var parameters = string.Join(", ", method.GetParameters().Select(p => p.ParameterType.Name + " " + p.Name));
                report.Note($"{method.Name}({parameters}): {body.GetILAsByteArray()!.Length} bytes IL, max stack {body.MaxStackSize}, locals [{string.Join(", ", locals)}], {body.ExceptionHandlingClauses.Count} catch");
            });
    }
}

static class Bodies
{
    static readonly Dictionary<ushort, OpCode> OpCodesByValue = typeof(OpCodes)
        .GetFields(BindingFlags.Public | BindingFlags.Static)
        .Select(f => (OpCode)f.GetValue(null)!)
        .ToDictionary(o => (ushort)o.Value);

    // III: every instruction decodes, every branch and handler boundary falls on one, and every
    // token names a row of the right table.
    public static void Check(Report report, PEReader pe, MetadataReader md)
    {
        report.Section("IL bodies");
        var names = new Names(md);
        foreach (var handle in md.MethodDefinitions)
        {
            var method = md.GetMethodDefinition(handle);
            report.Run($"IL of {md.GetString(method.Name)}", () =>
            {
                var body = pe.GetMethodBody(method.RelativeVirtualAddress);
                var il = body.GetILReader();
                var starts = new HashSet<int>();
                var targets = new List<int>();
                while (il.RemainingBytes > 0)
                {
                    starts.Add(il.Offset);
                    ushort value = il.ReadByte();
                    if (value == 0xfe) value = (ushort)(0xfe00 | il.ReadByte());
                    if (!OpCodesByValue.TryGetValue(value, out var opcode)) throw new InvalidDataException($"unknown opcode 0x{value:X}");
                    switch (opcode.OperandType)
                    {
                        case OperandType.InlineNone: break;
                        case OperandType.ShortInlineBrTarget: targets.Add(il.ReadSByte() + il.Offset); break;
                        case OperandType.InlineBrTarget: targets.Add(il.ReadInt32() + il.Offset); break;
                        case OperandType.ShortInlineI: case OperandType.ShortInlineVar: il.ReadByte(); break;
                        case OperandType.InlineVar: il.ReadUInt16(); break;
                        case OperandType.InlineI: case OperandType.ShortInlineR: il.ReadInt32(); break;
                        case OperandType.InlineI8: case OperandType.InlineR: il.ReadInt64(); break;
                        case OperandType.InlineString:
                            md.GetUserString(MetadataTokens.UserStringHandle(il.ReadInt32() & 0xffffff));
                            break;
                        case OperandType.InlineMethod:
                            Token(md, il.ReadInt32(), HandleKind.MethodDefinition, HandleKind.MemberReference);
                            break;
                        case OperandType.InlineField:
                            Token(md, il.ReadInt32(), HandleKind.FieldDefinition);
                            break;
                        case OperandType.InlineType:
                            Token(md, il.ReadInt32(), HandleKind.TypeDefinition, HandleKind.TypeReference);
                            break;
                        default: throw new InvalidDataException($"{opcode.Name} has an operand this image should not hold");
                    }
                }
                Tables.Require(targets.All(starts.Contains), "branches land on instructions");
                var ends = starts.Append(body.GetILReader().Length).ToHashSet();
                foreach (var region in body.ExceptionRegions)
                {
                    Tables.Require(region.Kind == ExceptionRegionKind.Catch, "catch regions");
                    Tables.Require(starts.Contains(region.TryOffset) && ends.Contains(region.TryOffset + region.TryLength)
                        && starts.Contains(region.HandlerOffset) && ends.Contains(region.HandlerOffset + region.HandlerLength), "regions on instruction boundaries");
                    Tables.Require(names.Of(region.CatchType) == "System.Exception", "catches System.Exception");
                }
                if (!body.LocalSignature.IsNil)
                    Tables.Require(md.GetStandaloneSignature(body.LocalSignature).GetKind() == StandaloneSignatureKind.LocalVariables, "locals signature");
            });
        }
    }

    static void Token(MetadataReader md, int token, params HandleKind[] kinds)
    {
        var handle = MetadataTokens.EntityHandle(token);
        Tables.Require(kinds.Contains(handle.Kind), $"token 0x{token:X8} of the wrong table");
        var row = MetadataTokens.GetRowNumber(handle);
        Tables.Require(MetadataTokens.TryGetTableIndex(handle.Kind, out var table) && row >= 1 && row <= md.GetTableRowCount(table),
            $"token 0x{token:X8} out of range");
    }
}

sealed class Names(MetadataReader md)
{
    public string Of(EntityHandle handle) => handle.Kind switch
    {
        HandleKind.TypeReference => Qualified(md.GetTypeReference((TypeReferenceHandle)handle).Namespace, md.GetTypeReference((TypeReferenceHandle)handle).Name),
        HandleKind.TypeDefinition => Qualified(md.GetTypeDefinition((TypeDefinitionHandle)handle).Namespace, md.GetTypeDefinition((TypeDefinitionHandle)handle).Name),
        HandleKind.MemberReference => Of(md.GetMemberReference((MemberReferenceHandle)handle).Parent) + "::" + md.GetString(md.GetMemberReference((MemberReferenceHandle)handle).Name),
        HandleKind.AssemblyReference => md.GetString(md.GetAssemblyReference((AssemblyReferenceHandle)handle).Name),
        _ => handle.Kind.ToString(),
    };

    string Qualified(StringHandle ns, StringHandle name) =>
        md.GetString(ns) is { Length: > 0 } space ? space + "." + md.GetString(name) : md.GetString(name);
}

// Signature types as text: "class [System.Windows]System.Windows.UIElement", the same whether
// a type is referenced from the app or defined in a stub.
sealed class SignatureText(string assembly) : ISignatureTypeProvider<string, object?>, ICustomAttributeTypeProvider<string>
{
    public string GetPrimitiveType(PrimitiveTypeCode typeCode) => typeCode.ToString();
    public string GetSZArrayType(string elementType) => elementType + "[]";

    public string GetTypeFromDefinition(MetadataReader reader, TypeDefinitionHandle handle, byte rawTypeKind)
    {
        var type = reader.GetTypeDefinition(handle);
        return Kind(rawTypeKind) + $"[{assembly}]{reader.GetString(type.Namespace)}.{reader.GetString(type.Name)}";
    }

    public string GetTypeFromReference(MetadataReader reader, TypeReferenceHandle handle, byte rawTypeKind)
    {
        var type = reader.GetTypeReference(handle);
        var scope = reader.GetAssemblyReference((AssemblyReferenceHandle)type.ResolutionScope);
        return Kind(rawTypeKind) + $"[{reader.GetString(scope.Name)}]{reader.GetString(type.Namespace)}.{reader.GetString(type.Name)}";
    }

    static string Kind(byte rawTypeKind) => rawTypeKind switch
    {
        (byte)SignatureTypeKind.ValueType => "valuetype ",
        (byte)SignatureTypeKind.Class => "class ",
        _ => "",
    };

    public string GetSystemType() => throw new NotSupportedException();
    public bool IsSystemType(string type) => false;
    public string GetTypeFromSerializedName(string name) => throw new NotSupportedException();
    public PrimitiveTypeCode GetUnderlyingEnumType(string type) => throw new NotSupportedException();
    public string GetArrayType(string elementType, ArrayShape shape) => throw new NotSupportedException();
    public string GetByReferenceType(string elementType) => throw new NotSupportedException();
    public string GetFunctionPointerType(MethodSignature<string> signature) => throw new NotSupportedException();
    public string GetGenericInstantiation(string genericType, ImmutableArray<string> typeArguments) => throw new NotSupportedException();
    public string GetGenericMethodParameter(object? genericContext, int index) => throw new NotSupportedException();
    public string GetGenericTypeParameter(object? genericContext, int index) => throw new NotSupportedException();
    public string GetModifiedType(string modifier, string unmodifiedType, bool isRequired) => throw new NotSupportedException();
    public string GetPinnedType(string elementType) => throw new NotSupportedException();
    public string GetPointerType(string elementType) => throw new NotSupportedException();
    public string GetTypeFromSpecification(MetadataReader reader, object? genericContext, TypeSpecificationHandle handle, byte rawTypeKind) => throw new NotSupportedException();
}

// Signature types as MetadataLoadContext types, each reference loaded from its assembly.
sealed class LoadedTypes(MetadataLoadContext context, Assembly app) : ISignatureTypeProvider<Type, object?>
{
    public Type GetPrimitiveType(PrimitiveTypeCode typeCode) =>
        context.CoreAssembly!.GetType("System." + typeCode, throwOnError: true)!;

    public Type GetSZArrayType(Type elementType) => elementType.MakeArrayType();

    public Type GetTypeFromDefinition(MetadataReader reader, TypeDefinitionHandle handle, byte rawTypeKind)
    {
        var type = reader.GetTypeDefinition(handle);
        return app.GetType($"{reader.GetString(type.Namespace)}.{reader.GetString(type.Name)}", throwOnError: true)!;
    }

    public Type GetTypeFromReference(MetadataReader reader, TypeReferenceHandle handle, byte rawTypeKind)
    {
        var type = reader.GetTypeReference(handle);
        var scope = reader.GetAssemblyReference((AssemblyReferenceHandle)type.ResolutionScope);
        var loaded = context.LoadFromAssemblyName(scope.GetAssemblyName())
            .GetType($"{reader.GetString(type.Namespace)}.{reader.GetString(type.Name)}", throwOnError: true)!;
        if (rawTypeKind != 0 && loaded.IsValueType != (rawTypeKind == (byte)SignatureTypeKind.ValueType))
            throw new InvalidDataException($"{loaded.FullName} referenced as the wrong kind of type");
        return loaded;
    }

    public Type GetArrayType(Type elementType, ArrayShape shape) => throw new NotSupportedException();
    public Type GetByReferenceType(Type elementType) => throw new NotSupportedException();
    public Type GetFunctionPointerType(MethodSignature<Type> signature) => throw new NotSupportedException();
    public Type GetGenericInstantiation(Type genericType, ImmutableArray<Type> typeArguments) => throw new NotSupportedException();
    public Type GetGenericMethodParameter(object? genericContext, int index) => throw new NotSupportedException();
    public Type GetGenericTypeParameter(object? genericContext, int index) => throw new NotSupportedException();
    public Type GetModifiedType(Type modifier, Type unmodifiedType, bool isRequired) => throw new NotSupportedException();
    public Type GetPinnedType(Type elementType) => throw new NotSupportedException();
    public Type GetPointerType(Type elementType) => throw new NotSupportedException();
    public Type GetTypeFromSpecification(MetadataReader reader, object? genericContext, TypeSpecificationHandle handle, byte rawTypeKind) => throw new NotSupportedException();
}
