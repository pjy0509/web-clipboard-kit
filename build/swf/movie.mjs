// clipboard-kit.swf: the Flash side of the plugin bridge (utils/plugins/bridge.ts), written as AVM2 bytecode.
//
// The document class, as ActionScript 3 would write it (every value `*`, so no class newer
// than Flash Player 9 is named where the verifier resolves types):
//
//   public class WebClipboardKit extends Sprite {
//     private var id, clipboard, area;
//     function WebClipboardKit() - checks the flashvars, finds flash.desktop.Clipboard, then
//                                  start() now or on addedToStage
//     private function start(e)  - stage, hit area, mouse listeners, writeText callback, `ready`
//     private function draw(e)   - the transparent hit area over the whole stage
//
// The hit area is a child Sprite, as ZeroClipboard's: the root of a movie is never the target of a
// mouse event (Ruffle's Avm2MousePick::combine_with_parent, after Flash Player).
//     private function relay(e)  - mouseover/mouseout/mousedown/mouseup
//     private function click(e)  - `click`, then copy() or `pasted(false, null, "unsupported")`
//     private function copy()    - `text`, `html`, the write, `copied`
//     private function send(event, args) - window.__webClipboardKit(event, id, ...args), never throws
//     private function valid(value, pattern) - a String the pattern matches whole
//     private function writeText(text = null) - the ExternalInterface callback
//   }
import { Abc, ClassFlag, NamespaceKind, Trait } from './abc.mjs';
import { Assembler } from './assembler.mjs';
import { movie } from './swf.mjs';

const ENTRY = '__webClipboardKit';
const ID_PATTERN = '^[A-Za-z0-9_-]{1,64}$';
const DOMAIN_PATTERN = '^[A-Za-z0-9.*:\\[\\]-]{1,253}$';
const CLIPBOARD_CLASS = 'flash.desktop.Clipboard';
const MOUSE_EVENTS = ['mouseOver', 'mouseOut', 'mouseDown', 'mouseUp'];

export function buildMovie() {
    const abc = new Abc();
    const publicNs = abc.namespace(NamespaceKind.package, '');
    const as3 = abc.namespace(NamespaceKind.namespace, 'http://adobe.com/AS3/2006/builtin');
    const own = abc.namespace(NamespaceKind.private, 'WebClipboardKit');
    // An untyped `a.b` as mxmlc compiles it: public, or AS3 for the builtins' methods.
    const open = abc.nsset([publicNs, as3]);
    const prop = (name) => abc.multiname(name, open);
    const element = abc.multinameL(open);
    const type = (pkg, name) => abc.qname(abc.namespace(NamespaceKind.package, pkg), name);
    const member = (name) => abc.qname(own, name);
    const text = (value) => abc.string(value);

    const T = {
        kit: type('', 'WebClipboardKit'),
        sprite: type('flash.display', 'Sprite'),
        string: type('', 'String'),
        error: type('', 'Error'),
        regExp: type('', 'RegExp'),
        externalInterface: type('flash.external', 'ExternalInterface'),
        security: type('flash.system', 'Security'),
        system: type('flash.system', 'System'),
        capabilities: type('flash.system', 'Capabilities'),
        applicationDomain: type('flash.system', 'ApplicationDomain'),
    };

    const M = {
        scriptInit: abc.method(),
        cinit: abc.method(),
        iinit: abc.method(),
        start: abc.method({ params: 1 }),
        draw: abc.method({ params: 1 }),
        relay: abc.method({ params: 1 }),
        click: abc.method({ params: 1 }),
        copy: abc.method(),
        send: abc.method({ params: 2 }),
        valid: abc.method({ params: 2 }),
        writeText: abc.method({ params: 1, optionalNull: 1 }),
    };

    // Every method body opens with `this` as its one local scope, as mxmlc and genswf9 write it.
    const body = (method, build, { prologue = true } = {}) => {
        const a = new Assembler(abc, method);
        if (prologue) a.getlocal(0).op('pushscope');
        build(a);
        a.finish();
    };
    // Pushes this.send(event, [...]): `args` pushes the extra values and returns their count.
    const send = (a, event, args = () => 0) => {
        a.getlocal(0).op('pushstring', text(event));
        a.op('newarray', args());
    };
    const restoreScope = (a) => a.getlocal(0).op('pushscope');
    const isString = (a, register) => a.getlocal(register).op('getlex', T.string).op('istypelate');
    const listen = (a, event, handler) => {
        a.op('pushstring', text(event)).getlocal(0).op('getproperty', member(handler));
        a.op('callpropvoid', prop('addEventListener'), 2);
    };
    const currentDomain = (a) => a.op('getlex', T.applicationDomain).op('getproperty', prop('currentDomain'));

    // Script: the class object, built as genswf9's generate_class_init does: the base class is the
    // innermost scope at newclass (avmplus checks it), then the class goes on the global object.
    body(M.scriptInit, (a) => {
        a.op('getscopeobject', 0);
        a.op('getlex', T.sprite).op('pushscope');
        a.op('getlex', T.sprite).op('newclass', 0);
        a.op('popscope');
        a.op('initproperty', T.kit);
        a.op('returnvoid');
    });

    body(M.cinit, (a) => a.op('returnvoid'));

    body(M.iinit, (a) => {
        const PARAMS = 1, DOMAINS = 2, INDEX = 3;
        a.getlocal(0).op('constructsuper', 0);

        a.getlocal(0).op('getproperty', prop('loaderInfo')).op('getproperty', prop('parameters')).setlocal(PARAMS);
        const idOk = a.label();
        a.getlocal(0).getlocal(PARAMS).op('getproperty', prop('id')).op('pushstring', text(ID_PATTERN));
        a.op('callproperty', member('valid'), 2).op('iftrue', idOk);
        a.op('returnvoid');
        a.place(idOk);
        a.getlocal(0).getlocal(PARAMS).op('getproperty', prop('id')).op('setproperty', member('id'));

        // Each valid entry of `domains` goes to Security.allowDomain on its own.
        const domainsDone = a.label(), next = a.label(), test = a.label(), each = a.label();
        a.getlocal(PARAMS).op('getproperty', prop('domains')).setlocal(DOMAINS);
        isString(a, DOMAINS).op('iffalse', domainsDone);
        a.getlocal(DOMAINS).op('pushstring', text(',')).op('callproperty', prop('split'), 1).setlocal(DOMAINS);
        a.op('pushbyte', 0).setlocal(INDEX);
        a.op('jump', test);
        a.loop(each);
        a.getlocal(0).getlocal(DOMAINS).getlocal(INDEX).op('getproperty', element);
        a.op('pushstring', text(DOMAIN_PATTERN)).op('callproperty', member('valid'), 2).op('iffalse', next);
        a.tryCatch(() => {
            a.op('getlex', T.security).getlocal(DOMAINS).getlocal(INDEX).op('getproperty', element);
            a.op('callpropvoid', prop('allowDomain'), 1);
        }, () => {
            a.op('pop');
            restoreScope(a);
        });
        a.place(next);
        a.getlocal(INDEX).op('increment').setlocal(INDEX);
        a.place(test);
        a.getlocal(INDEX).getlocal(DOMAINS).op('getproperty', prop('length')).op('iflt', each);
        a.place(domainsDone);

        // Flash Player 10+ has flash.desktop.Clipboard; looked up by name so Flash Player 9 verifies.
        const looked = a.label();
        a.tryCatch(() => {
            currentDomain(a).op('pushstring', text(CLIPBOARD_CLASS)).op('callproperty', prop('hasDefinition'), 1);
            a.op('iffalse', looked);
            a.getlocal(0);
            currentDomain(a).op('pushstring', text(CLIPBOARD_CLASS)).op('callproperty', prop('getDefinition'), 1);
            a.op('setproperty', member('clipboard'));
        }, () => {
            a.op('pop');
            restoreScope(a);
        }, looked);

        const waitForStage = a.label();
        a.getlocal(0).op('getproperty', prop('stage')).op('iffalse', waitForStage);
        a.getlocal(0).op('pushnull').op('callpropvoid', member('start'), 1);
        a.op('returnvoid');
        a.place(waitForStage);
        a.getlocal(0);
        listen(a, 'addedToStage', 'start');
        a.op('returnvoid');
    });

    body(M.start, (a) => {
        a.getlocal(0).op('pushstring', text('addedToStage')).getlocal(0).op('getproperty', member('start'));
        a.op('callpropvoid', prop('removeEventListener'), 2);
        a.getlocal(0).op('getproperty', prop('stage')).op('pushstring', text('noScale')).op('setproperty', prop('scaleMode'));
        a.getlocal(0).op('getproperty', prop('stage')).op('pushstring', text('TL')).op('setproperty', prop('align'));
        const area = () => a.getlocal(0).op('getproperty', member('area'));
        a.getlocal(0).op('findpropstrict', T.sprite).op('constructprop', T.sprite, 0).op('setproperty', member('area'));
        a.getlocal(0);
        area().op('callpropvoid', prop('addChild'), 1);
        area().op('pushtrue').op('setproperty', prop('buttonMode'));
        area().op('pushtrue').op('setproperty', prop('useHandCursor'));
        a.getlocal(0).op('pushnull').op('callpropvoid', member('draw'), 1);
        a.getlocal(0).op('getproperty', prop('stage'));
        listen(a, 'resize', 'draw');
        for (const event of MOUSE_EVENTS) {
            area();
            listen(a, event, 'relay');
        }
        area();
        listen(a, 'click', 'click');

        const registered = a.label();
        a.tryCatch(() => {
            a.op('getlex', T.externalInterface).op('getproperty', prop('available')).op('iffalse', registered);
            a.op('getlex', T.externalInterface).op('pushstring', text('writeText'));
            a.getlocal(0).op('getproperty', member('writeText'));
            a.op('callpropvoid', prop('addCallback'), 2);
        }, () => {
            a.op('pop');
            restoreScope(a);
        }, registered);

        const textOnly = a.label(), formats = a.label();
        send(a, 'ready', () => {
            a.op('getlex', T.capabilities).op('getproperty', prop('version'));
            a.getlocal(0).op('getproperty', member('clipboard')).op('iffalse', textOnly);
            a.op('pushstring', text('text,html')).op('jump', formats);
            a.place(textOnly);
            a.op('pushstring', text('text'));
            a.place(formats);
            return 2;
        });
        a.op('callpropvoid', member('send'), 2);
        a.op('returnvoid');
    });

    body(M.draw, (a) => {
        const GRAPHICS = 2;
        const stageSize = (name) => a.getlocal(0).op('getproperty', prop('stage')).op('getproperty', prop(name));
        a.getlocal(0).op('getproperty', member('area')).op('getproperty', prop('graphics')).setlocal(GRAPHICS);
        a.getlocal(GRAPHICS).op('callpropvoid', prop('clear'), 0);
        a.getlocal(GRAPHICS).op('pushint', abc.int(0xffffff)).op('pushbyte', 0).op('callpropvoid', prop('beginFill'), 2);
        a.getlocal(GRAPHICS).op('pushbyte', 0).op('pushbyte', 0);
        stageSize('stageWidth');
        stageSize('stageHeight');
        a.op('callpropvoid', prop('drawRect'), 4);
        a.getlocal(GRAPHICS).op('callpropvoid', prop('endFill'), 0);
        a.op('returnvoid');
    });

    // MouseEvent types are the protocol's names in camel case ("mouseOver" -> "mouseover").
    body(M.relay, (a) => {
        a.getlocal(0).getlocal(1).op('getproperty', prop('type')).op('callproperty', prop('toLowerCase'), 0);
        a.op('newarray', 0).op('callpropvoid', member('send'), 2);
        a.op('returnvoid');
    });

    body(M.click, (a) => {
        const ACTION = 2;
        const notCopy = a.label(), done = a.label();
        send(a, 'click');
        a.op('callproperty', member('send'), 2).setlocal(ACTION);
        a.getlocal(ACTION).op('pushstring', text('copy')).op('ifstrictne', notCopy);
        a.getlocal(0).op('callpropvoid', member('copy'), 0);
        a.op('returnvoid');
        a.place(notCopy);
        a.getlocal(ACTION).op('pushstring', text('paste')).op('ifstrictne', done);
        send(a, 'pasted', () => {
            a.op('pushfalse').op('pushnull').op('pushstring', text('unsupported'));
            return 3;
        });
        a.op('callpropvoid', member('send'), 2);
        a.place(done);
        a.op('returnvoid');
    });

    body(M.copy, (a) => {
        const TEXT = 1, HTML = 2, OK = 3, ERROR = 4, BOARD = 5, THROWN = 6;
        // A value the page returns is kept only when it is a String.
        const ask = (event, register) => {
            const kept = a.label();
            send(a, event);
            a.op('callproperty', member('send'), 2).setlocal(register);
            isString(a, register).op('iftrue', kept);
            a.op('pushnull').setlocal(register);
            a.place(kept);
        };
        ask('text', TEXT);
        const noHtml = a.label();
        a.op('pushnull').setlocal(HTML);
        a.getlocal(0).op('getproperty', member('clipboard')).op('iffalse', noHtml);
        ask('html', HTML);
        a.place(noHtml);

        const something = a.label();
        a.getlocal(TEXT).op('pushnull').op('ifstrictne', something);
        a.getlocal(HTML).op('pushnull').op('ifstrictne', something);
        send(a, 'copied', () => {
            a.op('pushfalse').op('pushstring', text('empty'));
            return 2;
        });
        a.op('callpropvoid', member('send'), 2);
        a.op('returnvoid');
        a.place(something);

        a.op('pushfalse').setlocal(OK);
        a.op('pushstring', text('')).setlocal(ERROR);
        const fallback = a.label(), noText = a.label(), written = a.label(), reported = a.label();
        const notError = a.label(), message = a.label();
        a.tryCatch(() => {
            a.getlocal(0).op('getproperty', member('clipboard')).op('iffalse', fallback);
            a.getlocal(0).op('getproperty', member('clipboard')).op('getproperty', prop('generalClipboard')).setlocal(BOARD);
            a.getlocal(BOARD).op('callpropvoid', prop('clear'), 0);
            a.getlocal(TEXT).op('pushnull').op('ifstricteq', noText);
            a.getlocal(BOARD).op('pushstring', text('air:text')).getlocal(TEXT);
            a.op('callproperty', prop('setData'), 2).op('convert_b').setlocal(OK);
            a.place(noText);
            a.getlocal(HTML).op('pushnull').op('ifstricteq', written);
            a.getlocal(BOARD).op('pushstring', text('air:html')).getlocal(HTML);
            a.op('callproperty', prop('setData'), 2).op('iffalse', written);
            a.op('pushtrue').setlocal(OK);
            a.op('jump', written);
            a.place(fallback);
            a.op('getlex', T.system).getlocal(TEXT).op('callpropvoid', prop('setClipboard'), 1);
            a.op('pushtrue').setlocal(OK);
            a.place(written);
            a.getlocal(OK).op('iftrue', reported);
            a.op('pushstring', text('not written')).setlocal(ERROR);
        }, () => {
            a.setlocal(THROWN);
            restoreScope(a);
            a.op('pushfalse').setlocal(OK);
            a.getlocal(THROWN).op('getlex', T.error).op('istypelate').op('iffalse', notError);
            a.getlocal(THROWN).op('getproperty', prop('message')).op('jump', message);
            a.place(notError);
            a.getlocal(THROWN);
            a.place(message);
            a.op('convert_s').setlocal(ERROR);
        }, reported);
        send(a, 'copied', () => {
            a.getlocal(OK).getlocal(ERROR);
            return 2;
        });
        a.op('callpropvoid', member('send'), 2);
        a.op('returnvoid');
    });

    // ExternalInterface.call.apply(ExternalInterface, [ENTRY, event, id].concat(args)); null on any failure.
    body(M.send, (a) => {
        const EVENT = 1, ARGS = 2;
        const unavailable = a.label();
        a.tryCatch(() => {
            a.op('getlex', T.externalInterface).op('getproperty', prop('available')).op('iffalse', unavailable);
            a.op('getlex', T.externalInterface).op('getproperty', prop('call'));
            a.op('getlex', T.externalInterface);
            a.op('pushstring', text(ENTRY)).getlocal(EVENT).getlocal(0).op('getproperty', member('id')).op('newarray', 3);
            a.getlocal(ARGS).op('callproperty', prop('concat'), 1);
            a.op('callproperty', prop('apply'), 2);
            a.op('returnvalue');
            a.place(unavailable);
            a.op('pushnull').op('returnvalue');
        }, () => {
            a.op('pop').op('pushnull').op('returnvalue');
        });
    });

    // ActionScript's RegExp is PCRE, whose `$` also matches before a final "\n": the match must be
    // the whole value, so "abc\n" fails where JavaScript's /^...$/ would fail it too.
    body(M.valid, (a) => {
        const VALUE = 1, PATTERN = 2, MATCH = 3;
        const isText = a.label(), matched = a.label();
        isString(a, VALUE).op('iftrue', isText);
        a.op('pushfalse').op('returnvalue');
        a.place(isText);
        a.op('findpropstrict', T.regExp).getlocal(PATTERN).op('constructprop', T.regExp, 1);
        a.getlocal(VALUE).op('callproperty', prop('exec'), 1).setlocal(MATCH);
        a.getlocal(MATCH).op('iftrue', matched);
        a.op('pushfalse').op('returnvalue');
        a.place(matched);
        a.getlocal(MATCH).op('pushbyte', 0).op('getproperty', element).getlocal(VALUE).op('strictequals');
        a.op('returnvalue');
    });

    // Flash Player 9 writes without a click; 10+ throws outside a user event, answered false.
    body(M.writeText, (a) => {
        const TEXT = 1;
        const isText = a.label();
        isString(a, TEXT).op('iftrue', isText);
        a.op('pushfalse').op('returnvalue');
        a.place(isText);
        a.tryCatch(() => {
            a.op('getlex', T.system).getlocal(TEXT).op('callpropvoid', prop('setClipboard'), 1);
            a.op('pushtrue').op('returnvalue');
        }, () => {
            a.op('pop').op('pushfalse').op('returnvalue');
        });
    });

    const kit = abc.klass({
        name: T.kit,
        superName: T.sprite,
        flags: ClassFlag.sealed,
        iinit: M.iinit,
        instanceTraits: [
            Trait.slot(member('id')),
            Trait.slot(member('clipboard')),
            Trait.slot(member('area')),
            ...['start', 'draw', 'relay', 'click', 'copy', 'send', 'valid', 'writeText']
                .map((name) => Trait.method(member(name), M[name])),
        ],
        cinit: M.cinit,
        classTraits: [],
    });
    abc.script({ init: M.scriptInit, traits: [Trait.class(T.kit, kit)] });

    return movie({
        version: 9,
        width: 100,
        height: 100,
        fps: 30,
        background: 0xffffff,
        abc: abc.toBuffer(),
        documentClass: 'WebClipboardKit',
    });
}
