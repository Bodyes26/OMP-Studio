// GENERATO da scripts/build-design-extension.mjs: non modificare.
// Sorgenti: extensions/studio-design.ts, extensions/design/, src/lib/design/,
// vendor/openpaper-core/ (OpenPaper, MIT: vedi THIRD-PARTY-NOTICES.md).
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e4) {
    throw mod = 0, e4;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// node_modules/kiwi-schema/kiwi.js
var require_kiwi = __commonJS({
  "node_modules/kiwi-schema/kiwi.js"(exports, module) {
    "use strict";
    var __defProp2 = Object.defineProperty;
    var __getOwnPropDesc2 = Object.getOwnPropertyDescriptor;
    var __getOwnPropNames2 = Object.getOwnPropertyNames;
    var __hasOwnProp2 = Object.prototype.hasOwnProperty;
    var __export2 = (target, all) => {
      for (var name in all)
        __defProp2(target, name, { get: all[name], enumerable: true });
    };
    var __copyProps2 = (to, from, except, desc) => {
      if (from && typeof from === "object" || typeof from === "function") {
        for (let key of __getOwnPropNames2(from))
          if (!__hasOwnProp2.call(to, key) && key !== except)
            __defProp2(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc2(from, key)) || desc.enumerable });
      }
      return to;
    };
    var __toCommonJS = (mod) => __copyProps2(__defProp2({}, "__esModule", { value: true }), mod);
    var kiwi_exports = {};
    __export2(kiwi_exports, {
      ByteBuffer: () => ByteBuffer,
      compileSchema: () => compileSchema2,
      compileSchemaCPP: () => compileSchemaCPP,
      compileSchemaCallbackCPP: () => compileSchemaCallbackCPP,
      compileSchemaJS: () => compileSchemaJS,
      compileSchemaSkew: () => compileSchemaSkew,
      compileSchemaSkewTypes: () => compileSchemaSkewTypes,
      compileSchemaTypeScript: () => compileSchemaTypeScript,
      decodeBinarySchema: () => decodeBinarySchema2,
      encodeBinarySchema: () => encodeBinarySchema,
      parseSchema: () => parseSchema,
      prettyPrintSchema: () => prettyPrintSchema
    });
    module.exports = __toCommonJS(kiwi_exports);
    var int32 = new Int32Array(1);
    var float32 = new Float32Array(int32.buffer);
    var ByteBuffer = class {
      constructor(data) {
        if (data && !(data instanceof Uint8Array)) {
          throw new Error("Must initialize a ByteBuffer with a Uint8Array");
        }
        this._data = data || new Uint8Array(256);
        this._index = 0;
        this.length = data ? data.length : 0;
      }
      toUint8Array() {
        return this._data.subarray(0, this.length);
      }
      readByte() {
        if (this._index + 1 > this._data.length) {
          throw new Error("Index out of bounds");
        }
        return this._data[this._index++];
      }
      readByteArray() {
        let length = this.readVarUint();
        let start = this._index;
        let end = start + length;
        if (end > this._data.length) {
          throw new Error("Read array out of bounds");
        }
        this._index = end;
        let result = new Uint8Array(length);
        result.set(this._data.subarray(start, end));
        return result;
      }
      readVarFloat() {
        let index = this._index;
        let data = this._data;
        let length = data.length;
        if (index + 1 > length) {
          throw new Error("Index out of bounds");
        }
        let first = data[index];
        if (first === 0) {
          this._index = index + 1;
          return 0;
        }
        if (index + 4 > length) {
          throw new Error("Index out of bounds");
        }
        let bits = first | data[index + 1] << 8 | data[index + 2] << 16 | data[index + 3] << 24;
        this._index = index + 4;
        bits = bits << 23 | bits >>> 9;
        int32[0] = bits;
        return float32[0];
      }
      readVarUint() {
        let value = 0;
        let shift = 0;
        do {
          var byte = this.readByte();
          value |= (byte & 127) << shift;
          shift += 7;
        } while (byte & 128 && shift < 35);
        return value >>> 0;
      }
      readVarInt() {
        let value = this.readVarUint() | 0;
        return value & 1 ? ~(value >>> 1) : value >>> 1;
      }
      readVarUint64() {
        let value = BigInt(0);
        let shift = BigInt(0);
        let seven = BigInt(7);
        let byte;
        while ((byte = this.readByte()) & 128 && shift < 56) {
          value |= BigInt(byte & 127) << shift;
          shift += seven;
        }
        value |= BigInt(byte) << shift;
        return value;
      }
      readVarInt64() {
        let value = this.readVarUint64();
        let one = BigInt(1);
        let sign = value & one;
        value >>= one;
        return sign ? ~value : value;
      }
      readString() {
        let result = "";
        while (true) {
          let codePoint;
          let a = this.readByte();
          if (a < 192) {
            codePoint = a;
          } else {
            let b = this.readByte();
            if (a < 224) {
              codePoint = (a & 31) << 6 | b & 63;
            } else {
              let c2 = this.readByte();
              if (a < 240) {
                codePoint = (a & 15) << 12 | (b & 63) << 6 | c2 & 63;
              } else {
                let d = this.readByte();
                codePoint = (a & 7) << 18 | (b & 63) << 12 | (c2 & 63) << 6 | d & 63;
              }
            }
          }
          if (codePoint === 0) {
            break;
          }
          if (codePoint < 65536) {
            result += String.fromCharCode(codePoint);
          } else {
            codePoint -= 65536;
            result += String.fromCharCode((codePoint >> 10) + 55296, (codePoint & (1 << 10) - 1) + 56320);
          }
        }
        return result;
      }
      _growBy(amount) {
        if (this.length + amount > this._data.length) {
          let data = new Uint8Array(this.length + amount << 1);
          data.set(this._data);
          this._data = data;
        }
        this.length += amount;
      }
      writeByte(value) {
        let index = this.length;
        this._growBy(1);
        this._data[index] = value;
      }
      writeByteArray(value) {
        this.writeVarUint(value.length);
        let index = this.length;
        this._growBy(value.length);
        this._data.set(value, index);
      }
      writeVarFloat(value) {
        let index = this.length;
        float32[0] = value;
        let bits = int32[0];
        bits = bits >>> 23 | bits << 9;
        if ((bits & 255) === 0) {
          this.writeByte(0);
          return;
        }
        this._growBy(4);
        let data = this._data;
        data[index] = bits;
        data[index + 1] = bits >> 8;
        data[index + 2] = bits >> 16;
        data[index + 3] = bits >> 24;
      }
      writeVarUint(value) {
        if (value < 0 || value > 4294967295)
          throw new Error("Outside uint range: " + value);
        do {
          let byte = value & 127;
          value >>>= 7;
          this.writeByte(value ? byte | 128 : byte);
        } while (value);
      }
      writeVarInt(value) {
        if (value < -2147483648 || value > 2147483647)
          throw new Error("Outside int range: " + value);
        this.writeVarUint((value << 1 ^ value >> 31) >>> 0);
      }
      writeVarUint64(value) {
        if (typeof value === "string")
          value = BigInt(value);
        else if (typeof value !== "bigint")
          throw new Error("Expected bigint but got " + typeof value + ": " + value);
        if (value < 0 || value > BigInt("0xFFFFFFFFFFFFFFFF"))
          throw new Error("Outside uint64 range: " + value);
        let mask = BigInt(127);
        let seven = BigInt(7);
        for (let i = 0; value > mask && i < 8; i++) {
          this.writeByte(Number(value & mask) | 128);
          value >>= seven;
        }
        this.writeByte(Number(value));
      }
      writeVarInt64(value) {
        if (typeof value === "string")
          value = BigInt(value);
        else if (typeof value !== "bigint")
          throw new Error("Expected bigint but got " + typeof value + ": " + value);
        if (value < -BigInt("0x8000000000000000") || value > BigInt("0x7FFFFFFFFFFFFFFF"))
          throw new Error("Outside int64 range: " + value);
        let one = BigInt(1);
        this.writeVarUint64(value < 0 ? ~(value << one) : value << one);
      }
      writeString(value) {
        let codePoint;
        for (let i = 0; i < value.length; i++) {
          let a = value.charCodeAt(i);
          if (i + 1 === value.length || a < 55296 || a >= 56320) {
            codePoint = a;
          } else {
            let b = value.charCodeAt(++i);
            codePoint = (a << 10) + b + (65536 - (55296 << 10) - 56320);
          }
          if (codePoint === 0) {
            throw new Error("Cannot encode a string containing the null character");
          }
          if (codePoint < 128) {
            this.writeByte(codePoint);
          } else {
            if (codePoint < 2048) {
              this.writeByte(codePoint >> 6 & 31 | 192);
            } else {
              if (codePoint < 65536) {
                this.writeByte(codePoint >> 12 & 15 | 224);
              } else {
                this.writeByte(codePoint >> 18 & 7 | 240);
                this.writeByte(codePoint >> 12 & 63 | 128);
              }
              this.writeByte(codePoint >> 6 & 63 | 128);
            }
            this.writeByte(codePoint & 63 | 128);
          }
        }
        this.writeByte(0);
      }
    };
    function quote(text2) {
      return JSON.stringify(text2);
    }
    function error(text2, line, column) {
      var error2 = new Error(text2);
      error2.line = line;
      error2.column = column;
      throw error2;
    }
    function compileDecode(definition29, definitions) {
      let lines = [];
      let indent = "  ";
      lines.push("function (bb) {");
      lines.push("  var result = {};");
      lines.push("  if (!(bb instanceof this.ByteBuffer)) {");
      lines.push("    bb = new this.ByteBuffer(bb);");
      lines.push("  }");
      lines.push("");
      if (definition29.kind === "MESSAGE") {
        lines.push("  while (true) {");
        lines.push("    switch (bb.readVarUint()) {");
        lines.push("      case 0:");
        lines.push("        return result;");
        lines.push("");
        indent = "        ";
      }
      for (let i = 0; i < definition29.fields.length; i++) {
        let field = definition29.fields[i];
        let code;
        switch (field.type) {
          case "bool": {
            code = "!!bb.readByte()";
            break;
          }
          case "byte": {
            code = "bb.readByte()";
            break;
          }
          case "int": {
            code = "bb.readVarInt()";
            break;
          }
          case "uint": {
            code = "bb.readVarUint()";
            break;
          }
          case "float": {
            code = "bb.readVarFloat()";
            break;
          }
          case "string": {
            code = "bb.readString()";
            break;
          }
          case "int64": {
            code = "bb.readVarInt64()";
            break;
          }
          case "uint64": {
            code = "bb.readVarUint64()";
            break;
          }
          default: {
            let type = definitions[field.type];
            if (!type) {
              error("Invalid type " + quote(field.type) + " for field " + quote(field.name), field.line, field.column);
            } else if (type.kind === "ENUM") {
              code = "this[" + quote(type.name) + "][bb.readVarUint()]";
            } else {
              code = "this[" + quote("decode" + type.name) + "](bb)";
            }
          }
        }
        if (definition29.kind === "MESSAGE") {
          lines.push("      case " + field.value + ":");
        }
        if (field.isArray) {
          if (field.isDeprecated) {
            if (field.type === "byte") {
              lines.push(indent + "bb.readByteArray();");
            } else {
              lines.push(indent + "var length = bb.readVarUint();");
              lines.push(indent + "while (length-- > 0) " + code + ";");
            }
          } else {
            if (field.type === "byte") {
              lines.push(indent + "result[" + quote(field.name) + "] = bb.readByteArray();");
            } else {
              lines.push(indent + "var length = bb.readVarUint();");
              lines.push(indent + "var values = result[" + quote(field.name) + "] = Array(length);");
              lines.push(indent + "for (var i = 0; i < length; i++) values[i] = " + code + ";");
            }
          }
        } else {
          if (field.isDeprecated) {
            lines.push(indent + code + ";");
          } else {
            lines.push(indent + "result[" + quote(field.name) + "] = " + code + ";");
          }
        }
        if (definition29.kind === "MESSAGE") {
          lines.push("        break;");
          lines.push("");
        }
      }
      if (definition29.kind === "MESSAGE") {
        lines.push("      default:");
        lines.push('        throw new Error("Attempted to parse invalid message");');
        lines.push("    }");
        lines.push("  }");
      } else {
        lines.push("  return result;");
      }
      lines.push("}");
      return lines.join("\n");
    }
    function compileEncode(definition29, definitions) {
      let lines = [];
      lines.push("function (message, bb) {");
      lines.push("  var isTopLevel = !bb;");
      lines.push("  if (isTopLevel) bb = new this.ByteBuffer();");
      for (let j = 0; j < definition29.fields.length; j++) {
        let field = definition29.fields[j];
        let code;
        if (field.isDeprecated) {
          continue;
        }
        switch (field.type) {
          case "bool": {
            code = "bb.writeByte(value);";
            break;
          }
          case "byte": {
            code = "bb.writeByte(value);";
            break;
          }
          case "int": {
            code = "bb.writeVarInt(value);";
            break;
          }
          case "uint": {
            code = "bb.writeVarUint(value);";
            break;
          }
          case "float": {
            code = "bb.writeVarFloat(value);";
            break;
          }
          case "string": {
            code = "bb.writeString(value);";
            break;
          }
          case "int64": {
            code = "bb.writeVarInt64(value);";
            break;
          }
          case "uint64": {
            code = "bb.writeVarUint64(value);";
            break;
          }
          default: {
            let type = definitions[field.type];
            if (!type) {
              throw new Error("Invalid type " + quote(field.type) + " for field " + quote(field.name));
            } else if (type.kind === "ENUM") {
              code = "var encoded = this[" + quote(type.name) + '][value]; if (encoded === void 0) throw new Error("Invalid value " + JSON.stringify(value) + ' + quote(" for enum " + quote(type.name)) + "); bb.writeVarUint(encoded);";
            } else {
              code = "this[" + quote("encode" + type.name) + "](value, bb);";
            }
          }
        }
        lines.push("");
        lines.push("  var value = message[" + quote(field.name) + "];");
        lines.push("  if (value != null) {");
        if (definition29.kind === "MESSAGE") {
          lines.push("    bb.writeVarUint(" + field.value + ");");
        }
        if (field.isArray) {
          if (field.type === "byte") {
            lines.push("    bb.writeByteArray(value);");
          } else {
            lines.push("    var values = value, n = values.length;");
            lines.push("    bb.writeVarUint(n);");
            lines.push("    for (var i = 0; i < n; i++) {");
            lines.push("      value = values[i];");
            lines.push("      " + code);
            lines.push("    }");
          }
        } else {
          lines.push("    " + code);
        }
        if (definition29.kind === "STRUCT") {
          lines.push("  } else {");
          lines.push("    throw new Error(" + quote("Missing required field " + quote(field.name)) + ");");
        }
        lines.push("  }");
      }
      if (definition29.kind === "MESSAGE") {
        lines.push("  bb.writeVarUint(0);");
      }
      lines.push("");
      lines.push("  if (isTopLevel) return bb.toUint8Array();");
      lines.push("}");
      return lines.join("\n");
    }
    function compileSchemaJS(schema) {
      let definitions = {};
      let name = schema.package;
      let js = [];
      if (name !== null) {
        js.push("var " + name + " = exports || " + name + " || {}, exports;");
      } else {
        js.push("var exports = exports || {};");
        name = "exports";
      }
      js.push(name + ".ByteBuffer = " + name + '.ByteBuffer || require("kiwi-schema").ByteBuffer;');
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        definitions[definition29.name] = definition29;
      }
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        switch (definition29.kind) {
          case "ENUM": {
            let value = {};
            for (let j = 0; j < definition29.fields.length; j++) {
              let field = definition29.fields[j];
              value[field.name] = field.value;
              value[field.value] = field.name;
            }
            js.push(name + "[" + quote(definition29.name) + "] = " + JSON.stringify(value, null, 2) + ";");
            break;
          }
          case "STRUCT":
          case "MESSAGE": {
            js.push("");
            js.push(name + "[" + quote("decode" + definition29.name) + "] = " + compileDecode(definition29, definitions) + ";");
            js.push("");
            js.push(name + "[" + quote("encode" + definition29.name) + "] = " + compileEncode(definition29, definitions) + ";");
            break;
          }
          default: {
            error("Invalid definition kind " + quote(definition29.kind), definition29.line, definition29.column);
            break;
          }
        }
      }
      js.push("");
      return js.join("\n");
    }
    function compileSchema2(schema) {
      let result = {
        ByteBuffer
      };
      new Function("exports", compileSchemaJS(schema))(result);
      return result;
    }
    function argumentForField(definitions, type, name) {
      switch (type) {
        case "bool":
          return { type: "bool ", name };
        case "byte":
          return { type: "uint8_t ", name };
        case "int":
          return { type: "int32_t ", name };
        case "uint":
          return { type: "uint32_t ", name };
        case "float":
          return { type: "float ", name };
        case "string":
          return { type: "const char *", name };
        case "int64":
          return { type: "int64_t ", name };
        case "uint64":
          return { type: "uint64_t ", name };
        default: {
          let definition29 = definitions[type];
          if (definition29.kind === "ENUM")
            return { type: definition29.name + " ", name };
          return null;
        }
      }
    }
    function extractStructArguments(definitions, prefix, fields, allowArrays) {
      let args = [];
      for (let i = 0; i < fields.length; i++) {
        let field = fields[i];
        let name = prefix + field.name;
        if (field.isArray && !allowArrays) {
          return null;
        }
        let arg = argumentForField(definitions, field.type, name);
        if (arg !== null) {
          args.push(arg);
          continue;
        }
        let type = definitions[field.type];
        if (type.kind !== "STRUCT") {
          return null;
        }
        let typeArgs = extractStructArguments(definitions, name + "_", type.fields, false);
        if (typeArgs === null) {
          return null;
        }
        args.push.apply(args, typeArgs);
      }
      return args;
    }
    function argToDeclaration(arg) {
      return arg.type + arg.name;
    }
    function argToName(arg) {
      return arg.name;
    }
    function argToNotRead(arg) {
      switch (arg.type) {
        case "bool ":
        case "uint8_t ":
          return "!bb.readByte(" + arg.name + ")";
        case "int32_t ":
          return "!bb.readVarInt(" + arg.name + ")";
        case "uint32_t ":
          return "!bb.readVarUint(" + arg.name + ")";
        case "float ":
          return "!bb.readVarFloat(" + arg.name + ")";
        case "const char *":
          return "!bb.readString(" + arg.name + ")";
        case "int64_t ":
          return "!bb.readVarInt64(" + arg.name + ")";
        case "uint64_t ":
          return "!bb.readVarUint64(" + arg.name + ")";
        default:
          return "!bb.readVarUint(reinterpret_cast<uint32_t &>(" + arg.name + "))";
      }
    }
    function argToWrite(arg) {
      switch (arg.type) {
        case "bool ":
        case "uint8_t ":
          return "_bb.writeByte(" + arg.name + ")";
        case "int32_t ":
          return "_bb.writeVarInt(" + arg.name + ")";
        case "uint32_t ":
          return "_bb.writeVarUint(" + arg.name + ")";
        case "float ":
          return "_bb.writeVarFloat(" + arg.name + ")";
        case "const char *":
          return "_bb.writeString(" + arg.name + ")";
        case "int64_t ":
          return "_bb.writeVarInt64(" + arg.name + ")";
        case "uint64_t ":
          return "_bb.writeVarUint64(" + arg.name + ")";
        default:
          return "_bb.writeVarUint(static_cast<uint32_t>(" + arg.name + "))";
      }
    }
    function emitReadField(cpp, definitions, definition29, field, indent) {
      let name = field.name;
      if (field.isArray) {
        let count = "_" + name + "_count";
        cpp.push(indent + "uint32_t " + count + ";");
        cpp.push(indent + "if (!bb.readVarUint(" + count + ")) return false;");
        if (!field.isDeprecated) {
          cpp.push(indent + "visitor.visit" + definition29.name + "_" + field.name + "_count(" + count + ");");
        }
        cpp.push(indent + "while (" + count + "-- > 0) {");
        indent += "  ";
        name += "_element";
      }
      let args = extractStructArguments(definitions, "", [field], true);
      if (args !== null) {
        for (let i = 0; i < args.length; i++) {
          cpp.push(indent + argToDeclaration(args[i]) + ";");
        }
        cpp.push(indent + "if (" + args.map(argToNotRead).join(" || ") + ") return false;");
        if (!field.isDeprecated) {
          cpp.push(indent + "visitor.visit" + definition29.name + "_" + name + "(" + args.map(argToName).join(", ") + ");");
        }
      } else {
        if (!field.isDeprecated) {
          cpp.push(indent + "visitor.visit" + definition29.name + "_" + name + "();");
        }
        let type = definitions[field.type];
        cpp.push(indent + "if (!parse" + type.name + "(bb, visitor)) return false;");
      }
      if (field.isArray) {
        cpp.push(indent.slice(2) + "}");
      }
    }
    function compileSchemaCallbackCPP(schema) {
      let definitions = {};
      let cpp = [];
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        definitions[definition29.name] = definition29;
      }
      if (schema.package !== null) {
        cpp.push("#ifndef INCLUDE_" + schema.package.toUpperCase() + "_H");
        cpp.push("#define INCLUDE_" + schema.package.toUpperCase() + "_H");
        cpp.push("");
      }
      cpp.push('#include "kiwi.h"');
      cpp.push("");
      if (schema.package !== null) {
        cpp.push("namespace " + schema.package + " {");
        cpp.push("");
      }
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        if (definition29.kind === "ENUM") {
          cpp.push("enum class " + definition29.name + " : uint32_t {");
          for (let j = 0; j < definition29.fields.length; j++) {
            let field = definition29.fields[j];
            if (!field.isDeprecated) {
              cpp.push("  " + field.name + " = " + field.value + ",");
            }
          }
          cpp.push("};");
          cpp.push("");
        }
      }
      for (let pass = 0; pass < 2; pass++) {
        let suffix = ") = 0;";
        if (pass === 0) {
          cpp.push("class Visitor {");
          cpp.push("public:");
        } else {
          cpp.push("class Writer : public Visitor {");
          cpp.push("private:");
          cpp.push("  kiwi::ByteBuffer &_bb;");
          cpp.push("public:");
          cpp.push("  Writer(kiwi::ByteBuffer &bb) : _bb(bb) {}");
          suffix = ") override;";
        }
        for (let i = 0; i < schema.definitions.length; i++) {
          let definition29 = schema.definitions[i];
          if (definition29.kind === "STRUCT") {
            let args = extractStructArguments(definitions, "", definition29.fields, false);
            if (args !== null) {
              cpp.push("  virtual void visit" + definition29.name + "(" + args.map(argToDeclaration).join(", ") + suffix);
              continue;
            }
          }
          if (definition29.kind === "STRUCT" || definition29.kind === "MESSAGE") {
            cpp.push("  virtual void begin" + definition29.name + "(" + suffix);
            for (let j = 0; j < definition29.fields.length; j++) {
              let field = definition29.fields[j];
              if (field.isDeprecated) {
                continue;
              }
              let name = field.name;
              if (field.isArray) {
                cpp.push("  virtual void visit" + definition29.name + "_" + field.name + "_count(uint32_t size" + suffix);
                name += "_element";
              }
              let args = extractStructArguments(definitions, "", [field], true);
              if (args !== null) {
                cpp.push("  virtual void visit" + definition29.name + "_" + name + "(" + args.map(argToDeclaration).join(", ") + suffix);
              } else {
                cpp.push("  virtual void visit" + definition29.name + "_" + name + "(" + suffix);
              }
            }
            cpp.push("  virtual void end" + definition29.name + "(" + suffix);
          }
        }
        cpp.push("};");
        cpp.push("");
      }
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        if (definition29.kind === "STRUCT" || definition29.kind === "MESSAGE") {
          cpp.push("bool parse" + definition29.name + "(kiwi::ByteBuffer &bb, Visitor &visitor);");
        }
      }
      cpp.push("");
      cpp.push("#ifdef IMPLEMENT_SCHEMA_H");
      cpp.push("");
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        if (definition29.kind === "STRUCT") {
          let args = extractStructArguments(definitions, "", definition29.fields, false);
          if (args !== null) {
            cpp.push("bool parse" + definition29.name + "(kiwi::ByteBuffer &bb, Visitor &visitor) {");
            for (let j = 0; j < args.length; j++) {
              cpp.push("  " + argToDeclaration(args[j]) + ";");
            }
            cpp.push("  if (" + args.map(argToNotRead).join(" || ") + ") return false;");
            cpp.push("  visitor.visit" + definition29.name + "(" + args.map(argToName).join(", ") + ");");
            cpp.push("  return true;");
            cpp.push("}");
            cpp.push("");
          } else {
            cpp.push("bool parse" + definition29.name + "(kiwi::ByteBuffer &bb, Visitor &visitor) {");
            cpp.push("  visitor.begin" + definition29.name + "();");
            for (let j = 0; j < definition29.fields.length; j++) {
              let field = definition29.fields[j];
              emitReadField(cpp, definitions, definition29, field, "  ");
            }
            cpp.push("  visitor.end" + definition29.name + "();");
            cpp.push("  return true;");
            cpp.push("}");
            cpp.push("");
          }
        } else if (definition29.kind === "MESSAGE") {
          cpp.push("bool parse" + definition29.name + "(kiwi::ByteBuffer &bb, Visitor &visitor) {");
          cpp.push("  visitor.begin" + definition29.name + "();");
          cpp.push("  while (true) {");
          cpp.push("    uint32_t _type;");
          cpp.push("    if (!bb.readVarUint(_type)) return false;");
          cpp.push("    switch (_type) {");
          cpp.push("      case 0: {");
          cpp.push("        visitor.end" + definition29.name + "();");
          cpp.push("        return true;");
          cpp.push("      }");
          for (let j = 0; j < definition29.fields.length; j++) {
            let field = definition29.fields[j];
            cpp.push("      case " + field.value + ": {");
            emitReadField(cpp, definitions, definition29, field, "        ");
            cpp.push("        break;");
            cpp.push("      }");
          }
          cpp.push("      default: return false;");
          cpp.push("    }");
          cpp.push("  }");
          cpp.push("}");
          cpp.push("");
        }
      }
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        if (definition29.kind === "STRUCT") {
          let args = extractStructArguments(definitions, "", definition29.fields, false);
          if (args !== null) {
            cpp.push("void Writer::visit" + definition29.name + "(" + args.map(argToDeclaration).join(", ") + ") {");
            for (let j = 0; j < args.length; j++) {
              cpp.push("  " + argToWrite(args[j]) + ";");
            }
            cpp.push("}");
            cpp.push("");
            continue;
          }
        }
        if (definition29.kind === "STRUCT" || definition29.kind === "MESSAGE") {
          cpp.push("void Writer::begin" + definition29.name + "() {");
          cpp.push("}");
          cpp.push("");
          for (let j = 0; j < definition29.fields.length; j++) {
            let field = definition29.fields[j];
            if (field.isDeprecated) {
              continue;
            }
            let name = field.name;
            if (field.isArray) {
              cpp.push("void Writer::visit" + definition29.name + "_" + field.name + "_count(uint32_t size) {");
              if (definition29.kind === "MESSAGE") {
                cpp.push("  _bb.writeVarUint(" + field.value + ");");
              }
              cpp.push("  _bb.writeVarUint(size);");
              cpp.push("}");
              cpp.push("");
              name += "_element";
            }
            let args = extractStructArguments(definitions, "", [field], true);
            if (args !== null) {
              cpp.push("void Writer::visit" + definition29.name + "_" + name + "(" + args.map(argToDeclaration).join(", ") + ") {");
              if (definition29.kind === "MESSAGE" && !field.isArray) {
                cpp.push("  _bb.writeVarUint(" + field.value + ");");
              }
              for (let k4 = 0; k4 < args.length; k4++) {
                cpp.push("  " + argToWrite(args[k4]) + ";");
              }
              cpp.push("}");
              cpp.push("");
            } else {
              cpp.push("void Writer::visit" + definition29.name + "_" + name + "() {");
              if (definition29.kind === "MESSAGE" && !field.isArray) {
                cpp.push("  _bb.writeVarUint(" + field.value + ");");
              }
              cpp.push("}");
              cpp.push("");
            }
          }
          cpp.push("void Writer::end" + definition29.name + "() {");
          if (definition29.kind === "MESSAGE") {
            cpp.push("  _bb.writeVarUint(0);");
          }
          cpp.push("}");
          cpp.push("");
        }
      }
      cpp.push("#endif");
      cpp.push("");
      if (schema.package !== null) {
        cpp.push("}");
        cpp.push("");
        cpp.push("#endif");
        cpp.push("");
      }
      return cpp.join("\n");
    }
    function cppType(definitions, field, isArray) {
      let type;
      switch (field.type) {
        case "bool":
          type = "bool";
          break;
        case "byte":
          type = "uint8_t";
          break;
        case "int":
          type = "int32_t";
          break;
        case "uint":
          type = "uint32_t";
          break;
        case "float":
          type = "float";
          break;
        case "string":
          type = "kiwi::String";
          break;
        case "int64":
          type = "int64_t";
          break;
        case "uint64":
          type = "uint64_t";
          break;
        default: {
          let definition29 = definitions[field.type];
          if (!definition29) {
            error("Invalid type " + quote(field.type) + " for field " + quote(field.name), field.line, field.column);
          }
          type = definition29.name;
          break;
        }
      }
      if (isArray) {
        type = "kiwi::Array<" + type + ">";
      }
      return type;
    }
    function cppFieldName(field) {
      return "_data_" + field.name;
    }
    function cppFlagIndex(i) {
      return i >> 5;
    }
    function cppFlagMask(i) {
      return 1 << i % 32 >>> 0;
    }
    function cppIsFieldPointer(definitions, field) {
      return !field.isArray && field.type in definitions && definitions[field.type].kind !== "ENUM";
    }
    function compileSchemaCPP(schema) {
      let definitions = {};
      let cpp = [];
      cpp.push('#include "kiwi.h"');
      cpp.push("");
      if (schema.package !== null) {
        cpp.push("namespace " + schema.package + " {");
        cpp.push("");
        cpp.push("#ifndef INCLUDE_" + schema.package.toUpperCase() + "_H");
        cpp.push("#define INCLUDE_" + schema.package.toUpperCase() + "_H");
        cpp.push("");
      }
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        definitions[definition29.name] = definition29;
      }
      cpp.push("class BinarySchema {");
      cpp.push("public:");
      cpp.push("  bool parse(kiwi::ByteBuffer &bb);");
      cpp.push("  const kiwi::BinarySchema &underlyingSchema() const { return _schema; }");
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        if (definition29.kind === "MESSAGE") {
          cpp.push("  bool skip" + definition29.name + "Field(kiwi::ByteBuffer &bb, uint32_t id) const;");
        }
      }
      cpp.push("");
      cpp.push("private:");
      cpp.push("  kiwi::BinarySchema _schema;");
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        if (definition29.kind === "MESSAGE") {
          cpp.push("  uint32_t _index" + definition29.name + " = 0;");
        }
      }
      cpp.push("};");
      cpp.push("");
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        if (definition29.kind === "ENUM") {
          cpp.push("enum class " + definition29.name + " : uint32_t {");
          for (let j = 0; j < definition29.fields.length; j++) {
            let field = definition29.fields[j];
            cpp.push("  " + field.name + " = " + field.value + ",");
          }
          cpp.push("};");
          cpp.push("");
        } else if (definition29.kind !== "STRUCT" && definition29.kind !== "MESSAGE") {
          error("Invalid definition kind " + quote(definition29.kind), definition29.line, definition29.column);
        }
      }
      for (let pass = 0; pass < 3; pass++) {
        let newline = false;
        if (pass === 2) {
          if (schema.package !== null) {
            cpp.push("#endif");
          }
          cpp.push("#ifdef IMPLEMENT_SCHEMA_H");
          cpp.push("");
          cpp.push("bool BinarySchema::parse(kiwi::ByteBuffer &bb) {");
          cpp.push("  if (!_schema.parse(bb)) return false;");
          for (let i = 0; i < schema.definitions.length; i++) {
            let definition29 = schema.definitions[i];
            if (definition29.kind === "MESSAGE") {
              cpp.push('  _schema.findDefinition("' + definition29.name + '", _index' + definition29.name + ");");
            }
          }
          cpp.push("  return true;");
          cpp.push("}");
          cpp.push("");
          for (let i = 0; i < schema.definitions.length; i++) {
            let definition29 = schema.definitions[i];
            if (definition29.kind === "MESSAGE") {
              cpp.push("bool BinarySchema::skip" + definition29.name + "Field(kiwi::ByteBuffer &bb, uint32_t id) const {");
              cpp.push("  return _schema.skipField(bb, _index" + definition29.name + ", id);");
              cpp.push("}");
              cpp.push("");
            }
          }
        }
        for (let i = 0; i < schema.definitions.length; i++) {
          let definition29 = schema.definitions[i];
          if (definition29.kind === "ENUM") {
            continue;
          }
          let fields = definition29.fields;
          if (pass === 0) {
            cpp.push("class " + definition29.name + ";");
            newline = true;
          } else if (pass === 1) {
            cpp.push("class " + definition29.name + " {");
            cpp.push("public:");
            cpp.push("  " + definition29.name + "() { (void)_flags; }");
            cpp.push("");
            for (let j = 0; j < fields.length; j++) {
              let field = fields[j];
              if (field.isDeprecated) {
                continue;
              }
              let type = cppType(definitions, field, field.isArray);
              if (cppIsFieldPointer(definitions, field)) {
                cpp.push("  " + type + " *" + field.name + "();");
                cpp.push("  const " + type + " *" + field.name + "() const;");
                cpp.push("  void set_" + field.name + "(" + type + " *value);");
              } else if (field.isArray) {
                cpp.push("  " + type + " *" + field.name + "();");
                cpp.push("  const " + type + " *" + field.name + "() const;");
                cpp.push("  " + type + " &set_" + field.name + "(kiwi::MemoryPool &pool, uint32_t count);");
              } else {
                cpp.push("  " + type + " *" + field.name + "();");
                cpp.push("  const " + type + " *" + field.name + "() const;");
                cpp.push("  void set_" + field.name + "(const " + type + " &value);");
              }
              cpp.push("");
            }
            cpp.push("  bool encode(kiwi::ByteBuffer &bb);");
            cpp.push("  bool decode(kiwi::ByteBuffer &bb, kiwi::MemoryPool &pool, const BinarySchema *schema = nullptr);");
            cpp.push("");
            cpp.push("private:");
            cpp.push("  uint32_t _flags[" + (fields.length + 31 >> 5) + "] = {};");
            let sizes = { "bool": 1, "byte": 1, "int": 4, "uint": 4, "float": 4 };
            let sortedFields = fields.slice().sort(function(a, b) {
              let sizeA = !a.isArray && sizes[a.type] || 8;
              let sizeB = !b.isArray && sizes[b.type] || 8;
              if (sizeA !== sizeB)
                return sizeB - sizeA;
              return fields.indexOf(a) - fields.indexOf(b);
            });
            for (let j = 0; j < sortedFields.length; j++) {
              let field = sortedFields[j];
              if (field.isDeprecated) {
                continue;
              }
              let name = cppFieldName(field);
              let type = cppType(definitions, field, field.isArray);
              if (cppIsFieldPointer(definitions, field)) {
                cpp.push("  " + type + " *" + name + " = {};");
              } else {
                cpp.push("  " + type + " " + name + " = {};");
              }
            }
            cpp.push("};");
            cpp.push("");
          } else {
            for (let j = 0; j < fields.length; j++) {
              let field = fields[j];
              let name = cppFieldName(field);
              let type = cppType(definitions, field, field.isArray);
              let flagIndex = cppFlagIndex(j);
              let flagMask = cppFlagMask(j);
              if (field.isDeprecated) {
                continue;
              }
              if (cppIsFieldPointer(definitions, field)) {
                cpp.push(type + " *" + definition29.name + "::" + field.name + "() {");
                cpp.push("  return " + name + ";");
                cpp.push("}");
                cpp.push("");
                cpp.push("const " + type + " *" + definition29.name + "::" + field.name + "() const {");
                cpp.push("  return " + name + ";");
                cpp.push("}");
                cpp.push("");
                cpp.push("void " + definition29.name + "::set_" + field.name + "(" + type + " *value) {");
                cpp.push("  " + name + " = value;");
                cpp.push("}");
                cpp.push("");
              } else if (field.isArray) {
                cpp.push(type + " *" + definition29.name + "::" + field.name + "() {");
                cpp.push("  return _flags[" + flagIndex + "] & " + flagMask + " ? &" + name + " : nullptr;");
                cpp.push("}");
                cpp.push("");
                cpp.push("const " + type + " *" + definition29.name + "::" + field.name + "() const {");
                cpp.push("  return _flags[" + flagIndex + "] & " + flagMask + " ? &" + name + " : nullptr;");
                cpp.push("}");
                cpp.push("");
                cpp.push(type + " &" + definition29.name + "::set_" + field.name + "(kiwi::MemoryPool &pool, uint32_t count) {");
                cpp.push("  _flags[" + flagIndex + "] |= " + flagMask + "; return " + name + " = pool.array<" + cppType(definitions, field, false) + ">(count);");
                cpp.push("}");
                cpp.push("");
              } else {
                cpp.push(type + " *" + definition29.name + "::" + field.name + "() {");
                cpp.push("  return _flags[" + flagIndex + "] & " + flagMask + " ? &" + name + " : nullptr;");
                cpp.push("}");
                cpp.push("");
                cpp.push("const " + type + " *" + definition29.name + "::" + field.name + "() const {");
                cpp.push("  return _flags[" + flagIndex + "] & " + flagMask + " ? &" + name + " : nullptr;");
                cpp.push("}");
                cpp.push("");
                cpp.push("void " + definition29.name + "::set_" + field.name + "(const " + type + " &value) {");
                cpp.push("  _flags[" + flagIndex + "] |= " + flagMask + "; " + name + " = value;");
                cpp.push("}");
                cpp.push("");
              }
            }
            cpp.push("bool " + definition29.name + "::encode(kiwi::ByteBuffer &_bb) {");
            for (let j = 0; j < fields.length; j++) {
              let field = fields[j];
              if (field.isDeprecated) {
                continue;
              }
              let name = cppFieldName(field);
              let value = field.isArray ? "_it" : name;
              let flagIndex = cppFlagIndex(j);
              let flagMask = cppFlagMask(j);
              let code;
              switch (field.type) {
                case "bool": {
                  code = "_bb.writeByte(" + value + ");";
                  break;
                }
                case "byte": {
                  code = "_bb.writeByte(" + value + ");";
                  break;
                }
                case "int": {
                  code = "_bb.writeVarInt(" + value + ");";
                  break;
                }
                case "uint": {
                  code = "_bb.writeVarUint(" + value + ");";
                  break;
                }
                case "float": {
                  code = "_bb.writeVarFloat(" + value + ");";
                  break;
                }
                case "string": {
                  code = "_bb.writeString(" + value + ".c_str());";
                  break;
                }
                case "int64": {
                  code = "_bb.writeVarInt64(" + value + ");";
                  break;
                }
                case "uint64": {
                  code = "_bb.writeVarUint64(" + value + ");";
                  break;
                }
                default: {
                  let type = definitions[field.type];
                  if (!type) {
                    error("Invalid type " + quote(field.type) + " for field " + quote(field.name), field.line, field.column);
                  } else if (type.kind === "ENUM") {
                    code = "_bb.writeVarUint(static_cast<uint32_t>(" + value + "));";
                  } else {
                    code = "if (!" + value + (cppIsFieldPointer(definitions, field) ? "->" : ".") + "encode(_bb)) return false;";
                  }
                }
              }
              let indent = "  ";
              if (definition29.kind === "STRUCT") {
                cpp.push("  if (" + field.name + "() == nullptr) return false;");
              } else {
                cpp.push("  if (" + field.name + "() != nullptr) {");
                indent = "    ";
              }
              if (definition29.kind === "MESSAGE") {
                cpp.push(indent + "_bb.writeVarUint(" + field.value + ");");
              }
              if (field.isArray) {
                cpp.push(indent + "_bb.writeVarUint(" + name + ".size());");
                cpp.push(indent + "for (" + cppType(definitions, field, false) + " &_it : " + name + ") " + code);
              } else {
                cpp.push(indent + code);
              }
              if (definition29.kind !== "STRUCT") {
                cpp.push("  }");
              }
            }
            if (definition29.kind === "MESSAGE") {
              cpp.push("  _bb.writeVarUint(0);");
            }
            cpp.push("  return true;");
            cpp.push("}");
            cpp.push("");
            cpp.push("bool " + definition29.name + "::decode(kiwi::ByteBuffer &_bb, kiwi::MemoryPool &_pool, const BinarySchema *_schema) {");
            for (let j = 0; j < fields.length; j++) {
              if (fields[j].isArray) {
                cpp.push("  uint32_t _count;");
                break;
              }
            }
            if (definition29.kind === "MESSAGE") {
              cpp.push("  while (true) {");
              cpp.push("    uint32_t _type;");
              cpp.push("    if (!_bb.readVarUint(_type)) return false;");
              cpp.push("    switch (_type) {");
              cpp.push("      case 0:");
              cpp.push("        return true;");
            }
            for (let j = 0; j < fields.length; j++) {
              let field = fields[j];
              let name = cppFieldName(field);
              let value = field.isArray ? "_it" : name;
              let isPointer = cppIsFieldPointer(definitions, field);
              let code;
              switch (field.type) {
                case "bool": {
                  code = "_bb.readByte(" + value + ")";
                  break;
                }
                case "byte": {
                  code = "_bb.readByte(" + value + ")";
                  break;
                }
                case "int": {
                  code = "_bb.readVarInt(" + value + ")";
                  break;
                }
                case "uint": {
                  code = "_bb.readVarUint(" + value + ")";
                  break;
                }
                case "float": {
                  code = "_bb.readVarFloat(" + value + ")";
                  break;
                }
                case "string": {
                  code = "_bb.readString(" + value + ", _pool)";
                  break;
                }
                case "int64": {
                  code = "_bb.readVarInt64(" + value + ")";
                  break;
                }
                case "uint64": {
                  code = "_bb.readVarUint64(" + value + ")";
                  break;
                }
                default: {
                  let type2 = definitions[field.type];
                  if (!type2) {
                    error("Invalid type " + quote(field.type) + " for field " + quote(field.name), field.line, field.column);
                  } else if (type2.kind === "ENUM") {
                    code = "_bb.readVarUint(reinterpret_cast<uint32_t &>(" + value + "))";
                  } else {
                    code = value + (isPointer ? "->" : ".") + "decode(_bb, _pool, _schema)";
                  }
                }
              }
              let type = cppType(definitions, field, false);
              let indent = "  ";
              if (definition29.kind === "MESSAGE") {
                cpp.push("      case " + field.value + ": {");
                indent = "        ";
              }
              if (field.isArray) {
                cpp.push(indent + "if (!_bb.readVarUint(_count)) return false;");
                if (field.isDeprecated) {
                  cpp.push(indent + "for (" + type + " &_it : _pool.array<" + cppType(definitions, field, false) + ">(_count)) if (!" + code + ") return false;");
                } else {
                  cpp.push(indent + "for (" + type + " &_it : set_" + field.name + "(_pool, _count)) if (!" + code + ") return false;");
                }
              } else {
                if (field.isDeprecated) {
                  if (isPointer) {
                    cpp.push(indent + type + " *" + name + " = _pool.allocate<" + type + ">();");
                  } else {
                    cpp.push(indent + type + " " + name + " = {};");
                  }
                  cpp.push(indent + "if (!" + code + ") return false;");
                } else {
                  if (isPointer) {
                    cpp.push(indent + name + " = _pool.allocate<" + type + ">();");
                  }
                  cpp.push(indent + "if (!" + code + ") return false;");
                  if (!isPointer) {
                    cpp.push(indent + "set_" + field.name + "(" + name + ");");
                  }
                }
              }
              if (definition29.kind === "MESSAGE") {
                cpp.push("        break;");
                cpp.push("      }");
              }
            }
            if (definition29.kind === "MESSAGE") {
              cpp.push("      default: {");
              cpp.push("        if (!_schema || !_schema->skip" + definition29.name + "Field(_bb, _type)) return false;");
              cpp.push("        break;");
              cpp.push("      }");
              cpp.push("    }");
              cpp.push("  }");
            } else {
              cpp.push("  return true;");
            }
            cpp.push("}");
            cpp.push("");
          }
        }
        if (pass === 2) {
          cpp.push("#endif");
          cpp.push("");
        } else if (newline)
          cpp.push("");
      }
      if (schema.package !== null) {
        cpp.push("}");
        cpp.push("");
      }
      return cpp.join("\n");
    }
    function popTrailingNewline(lines) {
      if (lines[lines.length - 1] === "") {
        lines.pop();
      }
    }
    function skewDefaultValueForField(definitions, field) {
      if (field.isArray) {
        return "null";
      }
      switch (field.type) {
        case "bool":
          return "false";
        case "byte":
        case "int":
        case "uint":
          return "0";
        case "float":
          return "0.0";
        case "string":
          return "null";
        case "int64":
        case "uint64":
          return "BigInt.new(0)";
      }
      let def2 = definitions[field.type];
      if (def2.kind === "ENUM") {
        if (def2.fields.length > 0) {
          return "." + def2.fields[0].name;
        }
        return "0 as " + field.type;
      }
      return "null";
    }
    function skewTypeForField(field) {
      let type;
      switch (field.type) {
        case "bool":
          type = "bool";
          break;
        case "byte":
        case "int":
        case "uint":
          type = "int";
          break;
        case "float":
          type = "double";
          break;
        case "string":
          type = "string";
          break;
        case "int64":
        case "uint64":
          type = "BigInt";
          break;
        default:
          type = field.type;
          break;
      }
      if (field.isArray) {
        type = "List<" + type + ">";
      }
      return type;
    }
    function compileSchemaSkew(schema) {
      let definitions = {};
      let indent = "";
      let lines = [];
      if (schema.package !== null) {
        lines.push("namespace " + schema.package + " {");
        indent += "  ";
      }
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        definitions[definition29.name] = definition29;
      }
      lines.push(indent + "class BinarySchema {");
      lines.push(indent + "  var _schema = Kiwi.BinarySchema.new");
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        if (definition29.kind === "MESSAGE") {
          lines.push(indent + "  var _index" + definition29.name + " = 0");
        }
      }
      lines.push("");
      lines.push(indent + "  def parse(bytes Uint8Array) {");
      lines.push(indent + "    _schema.parse(Kiwi.ByteBuffer.new(bytes))");
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        if (definition29.kind === "MESSAGE") {
          lines.push(indent + "    _index" + definition29.name + ' = _schema.findDefinition("' + definition29.name + '")');
        }
      }
      lines.push(indent + "  }");
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        if (definition29.kind === "MESSAGE") {
          lines.push("");
          lines.push(indent + "  def skip" + definition29.name + "Field(bb Kiwi.ByteBuffer, id int) {");
          lines.push(indent + "    _schema.skipField(bb, _index" + definition29.name + ", id)");
          lines.push(indent + "  }");
        }
      }
      lines.push(indent + "}");
      lines.push("");
      for (let i = 0; i < schema.definitions.length; i++) {
        let definition29 = schema.definitions[i];
        switch (definition29.kind) {
          case "ENUM": {
            let encode = {};
            let decode = {};
            lines.push(indent + "enum " + definition29.name + " {");
            for (let j = 0; j < definition29.fields.length; j++) {
              let field = definition29.fields[j];
              encode[field.name] = field.value;
              decode[field.value] = field.name;
              lines.push(indent + "  " + field.name);
            }
            lines.push(indent + "}");
            lines.push("");
            lines.push(indent + "namespace " + definition29.name + " {");
            lines.push(indent + "  const _encode = " + JSON.stringify(encode, null, 2).replace(/"/g, "").replace(/\n/g, "\n  " + indent));
            lines.push("");
            lines.push(indent + "  const _decode = " + JSON.stringify(decode, null, 2).replace(/"/g, "").replace(/\n/g, "\n  " + indent));
            lines.push("");
            lines.push(indent + "  def encode(value " + definition29.name + ") int {");
            lines.push(indent + "    return _encode[value]");
            lines.push(indent + "  }");
            lines.push("");
            lines.push(indent + "  def decode(value int) " + definition29.name + " {");
            lines.push(indent + "    if !(value in _decode) {");
            lines.push(indent + "      Kiwi.DecodeError.throwInvalidEnumValue(" + quote(definition29.name) + ")");
            lines.push(indent + "    }");
            lines.push(indent + "    return _decode[value]");
            lines.push(indent + "  }");
            lines.push(indent + "}");
            lines.push("");
            break;
          }
          case "STRUCT":
          case "MESSAGE": {
            lines.push(indent + "class " + definition29.name + " {");
            for (let j = 0; j < definition29.fields.length; j += 32) {
              lines.push(indent + "  var _flags" + (j >> 5) + " = 0");
            }
            for (let j = 0; j < definition29.fields.length; j++) {
              let field = definition29.fields[j];
              if (field.isDeprecated) {
                continue;
              }
              lines.push(indent + "  var _" + field.name + " " + skewTypeForField(field) + " = " + skewDefaultValueForField(definitions, field));
            }
            lines.push("");
            for (let j = 0; j < definition29.fields.length; j++) {
              let field = definition29.fields[j];
              if (field.isDeprecated) {
                continue;
              }
              let type = skewTypeForField(field);
              let flags = "_flags" + (j >> 5);
              let mask = "" + (1 << j % 32 >>> 0);
              lines.push(indent + "  def has_" + field.name + " bool {");
              lines.push(indent + "    return (" + flags + " & " + mask + ") != 0");
              lines.push(indent + "  }");
              lines.push("");
              lines.push(indent + "  def " + field.name + " " + type + " {");
              lines.push(indent + "    assert(has_" + field.name + ")");
              lines.push(indent + "    return _" + field.name);
              lines.push(indent + "  }");
              lines.push("");
              lines.push(indent + "  def " + field.name + "=(value " + type + ") {");
              lines.push(indent + "    _" + field.name + " = value");
              lines.push(indent + "    " + flags + " |= " + mask);
              lines.push(indent + "  }");
              lines.push("");
            }
            lines.push(indent + "  def encode(bb Kiwi.ByteBuffer) {");
            for (let j = 0; j < definition29.fields.length; j++) {
              let field = definition29.fields[j];
              if (field.isDeprecated) {
                continue;
              }
              let value = "_" + field.name;
              let code;
              if (field.isArray) {
                value = "value";
              }
              switch (field.type) {
                case "bool": {
                  code = "bb.writeByte(" + value + " as int)";
                  break;
                }
                case "byte": {
                  code = "bb.writeByte(" + value + ")";
                  break;
                }
                case "int": {
                  code = "bb.writeVarInt(" + value + ")";
                  break;
                }
                case "uint": {
                  code = "bb.writeVarUint(" + value + ")";
                  break;
                }
                case "float": {
                  code = "bb.writeVarFloat(" + value + ")";
                  break;
                }
                case "string": {
                  code = "bb.writeString(" + value + ")";
                  break;
                }
                case "int64": {
                  code = "bb.writeVarInt64(" + value + ")";
                  break;
                }
                case "uint64": {
                  code = "bb.writeVarUint64(" + value + ")";
                  break;
                }
                default: {
                  let type = definitions[field.type];
                  if (!type) {
                    error("Invalid type " + quote(field.type) + " for field " + quote(field.name), field.line, field.column);
                  } else if (type.kind === "ENUM") {
                    code = "bb.writeVarUint(" + type.name + ".encode(" + value + "))";
                  } else {
                    code = value + ".encode(bb)";
                  }
                }
              }
              let nestedIndent2 = indent + "    ";
              if (definition29.kind === "STRUCT") {
                lines.push(nestedIndent2 + "assert(has_" + field.name + ")");
              } else {
                lines.push(nestedIndent2 + "if has_" + field.name + " {");
                nestedIndent2 += "  ";
              }
              if (definition29.kind === "MESSAGE") {
                lines.push(nestedIndent2 + "bb.writeVarUint(" + field.value + ")");
              }
              if (field.isArray) {
                lines.push(nestedIndent2 + "bb.writeVarUint(_" + field.name + ".count)");
                lines.push(nestedIndent2 + "for value in _" + field.name + " {");
                lines.push(nestedIndent2 + "  " + code);
                lines.push(nestedIndent2 + "}");
              } else {
                lines.push(nestedIndent2 + code);
              }
              if (definition29.kind !== "STRUCT") {
                lines.push(indent + "    }");
              }
              lines.push("");
            }
            if (definition29.kind === "MESSAGE") {
              lines.push(indent + "    bb.writeVarUint(0)");
            } else {
              popTrailingNewline(lines);
            }
            lines.push(indent + "  }");
            lines.push("");
            lines.push(indent + "  def encode Uint8Array {");
            lines.push(indent + "    var bb = Kiwi.ByteBuffer.new");
            lines.push(indent + "    encode(bb)");
            lines.push(indent + "    return bb.toUint8Array");
            lines.push(indent + "  }");
            lines.push(indent + "}");
            lines.push("");
            lines.push(indent + "namespace " + definition29.name + " {");
            lines.push(indent + "  def decode(bytes Uint8Array) " + definition29.name + " {");
            lines.push(indent + "    return decode(Kiwi.ByteBuffer.new(bytes), null)");
            lines.push(indent + "  }");
            lines.push("");
            lines.push(indent + "  def decode(bytes Uint8Array, schema BinarySchema) " + definition29.name + " {");
            lines.push(indent + "    return decode(Kiwi.ByteBuffer.new(bytes), schema)");
            lines.push(indent + "  }");
            lines.push("");
            lines.push(indent + "  def decode(bb Kiwi.ByteBuffer, schema BinarySchema) " + definition29.name + " {");
            lines.push(indent + "    var self = new");
            for (let j = 0; j < definition29.fields.length; j++) {
              if (definition29.fields[j].isArray) {
                lines.push(indent + "    var count = 0");
                break;
              }
            }
            let nestedIndent = indent + "  ";
            if (definition29.kind === "MESSAGE") {
              lines.push(indent + "    while true {");
              lines.push(indent + "      var type = bb.readVarUint");
              lines.push(indent + "      switch type {");
              lines.push(indent + "        case 0 {");
              lines.push(indent + "          break");
              lines.push(indent + "        }");
              lines.push("");
              nestedIndent += "      ";
            }
            for (let j = 0; j < definition29.fields.length; j++) {
              let field = definition29.fields[j];
              let code;
              switch (field.type) {
                case "bool": {
                  code = field.isDeprecated ? "bb.readByte" : "bb.readByte as bool";
                  break;
                }
                case "byte": {
                  code = "bb.readByte";
                  break;
                }
                case "int": {
                  code = "bb.readVarInt";
                  break;
                }
                case "uint": {
                  code = "bb.readVarUint";
                  break;
                }
                case "float": {
                  code = "bb.readVarFloat";
                  break;
                }
                case "string": {
                  code = "bb.readString";
                  break;
                }
                case "int64": {
                  code = "bb.readVarInt64";
                  break;
                }
                case "uint64": {
                  code = "bb.readVarUint64";
                  break;
                }
                default: {
                  let type = definitions[field.type];
                  if (!type) {
                    error("Invalid type " + quote(field.type) + " for field " + quote(field.name), field.line, field.column);
                  } else if (type.kind === "ENUM") {
                    code = type.name + ".decode(bb.readVarUint)";
                  } else {
                    code = type.name + ".decode(bb, schema)";
                  }
                }
              }
              if (definition29.kind === "MESSAGE") {
                lines.push(nestedIndent + "case " + field.value + " {");
              }
              if (field.isArray) {
                if (field.isDeprecated) {
                  lines.push(nestedIndent + "  for i in 0..bb.readVarUint {");
                  lines.push(nestedIndent + "    " + code);
                  lines.push(nestedIndent + "  }");
                } else {
                  lines.push(nestedIndent + "  count = bb.readVarUint");
                  lines.push(nestedIndent + "  self." + field.name + " = []");
                  lines.push(nestedIndent + "  for array = self._" + field.name + "; count != 0; count-- {");
                  lines.push(nestedIndent + "    array.append(" + code + ")");
                  lines.push(nestedIndent + "  }");
                }
              } else {
                if (field.isDeprecated) {
                  lines.push(nestedIndent + "  " + code);
                } else {
                  lines.push(nestedIndent + "  self." + field.name + " = " + code);
                }
              }
              if (definition29.kind === "MESSAGE") {
                lines.push(nestedIndent + "}");
                lines.push("");
              }
            }
            if (definition29.kind === "MESSAGE") {
              lines.push(indent + "        default {");
              lines.push(indent + "          if schema == null { Kiwi.DecodeError.throwInvalidMessage }");
              lines.push(indent + "          else { schema.skip" + definition29.name + "Field(bb, type) }");
              lines.push(indent + "        }");
              lines.push(indent + "      }");
              lines.push(indent + "    }");
            }
            lines.push(indent + "    return self");
            lines.push(indent + "  }");
            lines.push(indent + "}");
            lines.push("");
            break;
          }
          default: {
            error("Invalid definition kind " + quote(definition29.kind), definition29.line, definition29.column);
            break;
          }
        }
      }
      if (schema.package !== null) {
        popTrailingNewline(lines);
        lines.push("}");
      }
      lines.push("");
      return lines.join("\n");
    }
    function compileSchemaSkewTypes(schema) {
      var indent = "";
      var lines = [];
      if (schema.package !== null) {
        lines.push("namespace " + schema.package + " {");
        indent += "  ";
      }
      for (var i = 0; i < schema.definitions.length; i++) {
        var definition29 = schema.definitions[i];
        if (definition29.kind === "ENUM") {
          lines.push(indent + "type " + definition29.name + " : string {");
          lines.push(indent + "  @alwaysinline");
          lines.push(indent + "  def toString string { return self as string }");
          lines.push(indent + "}");
          if (definition29.fields.length > 0) {
            lines.push(indent + "namespace " + definition29.name + " {");
            for (var j = 0; j < definition29.fields.length; j++) {
              lines.push(indent + "  @alwaysinline");
              lines.push(indent + "  def " + definition29.fields[j].name + " " + definition29.name + " { return " + JSON.stringify(definition29.fields[j].name) + " as " + definition29.name + " }");
            }
            lines.push(indent + "}");
          }
          lines.push("");
        }
      }
      for (var i = 0; i < schema.definitions.length; i++) {
        var definition29 = schema.definitions[i];
        if (definition29.kind === "STRUCT" || definition29.kind === "MESSAGE") {
          lines.push(indent + "@import");
          lines.push(indent + "class " + definition29.name + " {");
          for (var j = 0; j < definition29.fields.length; j++) {
            var field = definition29.fields[j];
            var type;
            if (field.isDeprecated) {
              continue;
            }
            switch (field.type) {
              case "byte":
              case "uint":
                type = "int";
                break;
              case "float":
                type = "double";
                break;
              case "int64":
              case "uint64":
                type = "BigInt";
                break;
              default:
                type = field.type;
                break;
            }
            if (field.type === "byte" && field.isArray)
              type = "Uint8Array";
            else if (field.isArray)
              type = "List<" + type + ">";
            lines.push(indent + "  var " + field.name + " " + type);
            lines.push(indent + "  @alwaysinline");
            lines.push(indent + "  def has_" + field.name + " bool { return self." + field.name + " != dynamic.void(0) }");
          }
          lines.push(indent + "}");
          lines.push("");
          lines.push(indent + "namespace " + definition29.name + " {");
          lines.push(indent + "  @alwaysinline");
          lines.push(indent + "  def new " + definition29.name + " { return {} as dynamic }");
          lines.push(indent + "}");
          lines.push("");
        } else if (definition29.kind !== "ENUM") {
          error("Invalid definition kind " + quote(definition29.kind), definition29.line, definition29.column);
        }
      }
      lines.push(indent + "@import");
      lines.push(indent + "class Schema {");
      for (var i = 0; i < schema.definitions.length; i++) {
        var definition29 = schema.definitions[i];
        if (definition29.kind === "ENUM") {
          lines.push(indent + "  const " + definition29.name + " dynamic");
        } else if (definition29.kind === "STRUCT" || definition29.kind === "MESSAGE") {
          lines.push(indent + "  def encode" + definition29.name + "(message " + definition29.name + ") Uint8Array");
          lines.push(indent + "  def decode" + definition29.name + "(buffer Uint8Array) " + definition29.name);
        }
      }
      lines.push(indent + "}");
      if (schema.package !== null) {
        lines.push("}");
      }
      lines.push("");
      return lines.join("\n");
    }
    function compileSchemaTypeScript(schema) {
      var indent = "";
      var lines = [];
      if (schema.package !== null) {
        lines.push("export namespace " + schema.package + " {");
        indent += "  ";
      }
      for (var i = 0; i < schema.definitions.length; i++) {
        var definition29 = schema.definitions[i];
        if (definition29.kind === "ENUM") {
          lines.push(indent + "export type " + definition29.name + " =");
          for (var j = 0; j < definition29.fields.length; j++) {
            lines.push(indent + "  " + JSON.stringify(definition29.fields[j].name) + (j + 1 < definition29.fields.length ? " |" : ";"));
          }
          if (!definition29.fields.length) {
            lines.push(indent + "  any;");
          }
          lines.push("");
        }
      }
      for (var i = 0; i < schema.definitions.length; i++) {
        var definition29 = schema.definitions[i];
        if (definition29.kind === "STRUCT" || definition29.kind === "MESSAGE") {
          lines.push(indent + "export interface " + definition29.name + " {");
          for (var j = 0; j < definition29.fields.length; j++) {
            var field = definition29.fields[j];
            var type;
            if (field.isDeprecated) {
              continue;
            }
            switch (field.type) {
              case "bool":
                type = "boolean";
                break;
              case "byte":
              case "int":
              case "uint":
              case "float":
                type = "number";
                break;
              case "int64":
              case "uint64":
                type = "bigint";
                break;
              default:
                type = field.type;
                break;
            }
            if (field.type === "byte" && field.isArray)
              type = "Uint8Array";
            else if (field.isArray)
              type += "[]";
            lines.push(indent + "  " + field.name + (definition29.kind === "MESSAGE" ? "?" : "") + ": " + type + ";");
          }
          lines.push(indent + "}");
          lines.push("");
        } else if (definition29.kind !== "ENUM") {
          error("Invalid definition kind " + quote(definition29.kind), definition29.line, definition29.column);
        }
      }
      lines.push(indent + "export interface Schema {");
      for (var i = 0; i < schema.definitions.length; i++) {
        var definition29 = schema.definitions[i];
        if (definition29.kind === "ENUM") {
          lines.push(indent + "  " + definition29.name + ": any;");
        } else if (definition29.kind === "STRUCT" || definition29.kind === "MESSAGE") {
          lines.push(indent + "  encode" + definition29.name + "(message: " + definition29.name + "): Uint8Array;");
          lines.push(indent + "  decode" + definition29.name + "(buffer: Uint8Array): " + definition29.name + ";");
        }
      }
      lines.push(indent + "}");
      if (schema.package !== null) {
        lines.push("}");
      }
      lines.push("");
      return lines.join("\n");
    }
    var types = ["bool", "byte", "int", "uint", "float", "string", "int64", "uint64"];
    var kinds = ["ENUM", "STRUCT", "MESSAGE"];
    function decodeBinarySchema2(buffer) {
      let bb = buffer instanceof ByteBuffer ? buffer : new ByteBuffer(buffer);
      let definitionCount = bb.readVarUint();
      let definitions = [];
      for (let i = 0; i < definitionCount; i++) {
        let definitionName = bb.readString();
        let kind = bb.readByte();
        let fieldCount = bb.readVarUint();
        let fields = [];
        for (let j = 0; j < fieldCount; j++) {
          let fieldName = bb.readString();
          let type = bb.readVarInt();
          let isArray = !!(bb.readByte() & 1);
          let value = bb.readVarUint();
          fields.push({
            name: fieldName,
            line: 0,
            column: 0,
            type: kinds[kind] === "ENUM" ? null : type,
            isArray,
            isDeprecated: false,
            value
          });
        }
        definitions.push({
          name: definitionName,
          line: 0,
          column: 0,
          kind: kinds[kind],
          fields
        });
      }
      for (let i = 0; i < definitionCount; i++) {
        let fields = definitions[i].fields;
        for (let j = 0; j < fields.length; j++) {
          let field = fields[j];
          let type = field.type;
          if (type !== null && type < 0) {
            if (~type >= types.length) {
              throw new Error("Invalid type " + type);
            }
            field.type = types[~type];
          } else {
            if (type !== null && type >= definitions.length) {
              throw new Error("Invalid type " + type);
            }
            field.type = type === null ? null : definitions[type].name;
          }
        }
      }
      return {
        package: null,
        definitions
      };
    }
    function encodeBinarySchema(schema) {
      let bb = new ByteBuffer();
      let definitions = schema.definitions;
      let definitionIndex = {};
      bb.writeVarUint(definitions.length);
      for (let i = 0; i < definitions.length; i++) {
        definitionIndex[definitions[i].name] = i;
      }
      for (let i = 0; i < definitions.length; i++) {
        let definition29 = definitions[i];
        bb.writeString(definition29.name);
        bb.writeByte(kinds.indexOf(definition29.kind));
        bb.writeVarUint(definition29.fields.length);
        for (let j = 0; j < definition29.fields.length; j++) {
          let field = definition29.fields[j];
          let type = types.indexOf(field.type);
          bb.writeString(field.name);
          bb.writeVarInt(type === -1 ? definitionIndex[field.type] : ~type);
          bb.writeByte(field.isArray ? 1 : 0);
          bb.writeVarUint(field.value);
        }
      }
      return bb.toUint8Array();
    }
    var nativeTypes = [
      "bool",
      "byte",
      "float",
      "int",
      "int64",
      "string",
      "uint",
      "uint64"
    ];
    var reservedNames = [
      "ByteBuffer",
      "package"
    ];
    var regex = /((?:-|\b)\d+\b|[=;{}]|\[\]|\[deprecated\]|\b[A-Za-z_][A-Za-z0-9_]*\b|\/\/.*|\s+)/g;
    var identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
    var whitespace2 = /^\/\/.*|\s+$/;
    var equals = /^=$/;
    var endOfFile = /^$/;
    var semicolon = /^;$/;
    var integer = /^-?\d+$/;
    var leftBrace = /^\{$/;
    var rightBrace = /^\}$/;
    var arrayToken = /^\[\]$/;
    var enumKeyword = /^enum$/;
    var structKeyword = /^struct$/;
    var messageKeyword = /^message$/;
    var packageKeyword = /^package$/;
    var deprecatedToken = /^\[deprecated\]$/;
    function tokenize2(text2) {
      let parts = text2.split(regex);
      let tokens = [];
      let column = 0;
      let line = 0;
      for (let i = 0; i < parts.length; i++) {
        let part = parts[i];
        if (i & 1) {
          if (!whitespace2.test(part)) {
            tokens.push({
              text: part,
              line: line + 1,
              column: column + 1
            });
          }
        } else if (part !== "") {
          error("Syntax error " + quote(part), line + 1, column + 1);
        }
        let lines = part.split("\n");
        if (lines.length > 1)
          column = 0;
        line += lines.length - 1;
        column += lines[lines.length - 1].length;
      }
      tokens.push({
        text: "",
        line,
        column
      });
      return tokens;
    }
    function parse5(tokens) {
      function current() {
        return tokens[index];
      }
      function eat(test) {
        if (test.test(current().text)) {
          index++;
          return true;
        }
        return false;
      }
      function expect(test, expected) {
        if (!eat(test)) {
          let token = current();
          error("Expected " + expected + " but found " + quote(token.text), token.line, token.column);
        }
      }
      function unexpectedToken() {
        let token = current();
        error("Unexpected token " + quote(token.text), token.line, token.column);
      }
      let definitions = [];
      let packageText = null;
      let index = 0;
      if (eat(packageKeyword)) {
        packageText = current().text;
        expect(identifier, "identifier");
        expect(semicolon, '";"');
      }
      while (index < tokens.length && !eat(endOfFile)) {
        let fields = [];
        let kind;
        if (eat(enumKeyword))
          kind = "ENUM";
        else if (eat(structKeyword))
          kind = "STRUCT";
        else if (eat(messageKeyword))
          kind = "MESSAGE";
        else
          unexpectedToken();
        let name = current();
        expect(identifier, "identifier");
        expect(leftBrace, '"{"');
        while (!eat(rightBrace)) {
          let type = null;
          let isArray = false;
          let isDeprecated = false;
          if (kind !== "ENUM") {
            type = current().text;
            expect(identifier, "identifier");
            isArray = eat(arrayToken);
          }
          let field = current();
          expect(identifier, "identifier");
          let value = null;
          if (kind !== "STRUCT") {
            expect(equals, '"="');
            value = current();
            expect(integer, "integer");
            if ((+value.text | 0) + "" !== value.text) {
              error("Invalid integer " + quote(value.text), value.line, value.column);
            }
          }
          let deprecated = current();
          if (eat(deprecatedToken)) {
            if (kind !== "MESSAGE") {
              error("Cannot deprecate this field", deprecated.line, deprecated.column);
            }
            isDeprecated = true;
          }
          expect(semicolon, '";"');
          fields.push({
            name: field.text,
            line: field.line,
            column: field.column,
            type,
            isArray,
            isDeprecated,
            value: value !== null ? +value.text | 0 : fields.length + 1
          });
        }
        definitions.push({
          name: name.text,
          line: name.line,
          column: name.column,
          kind,
          fields
        });
      }
      return {
        package: packageText,
        definitions
      };
    }
    function verify(root) {
      let definedTypes = nativeTypes.slice();
      let definitions = {};
      for (let i = 0; i < root.definitions.length; i++) {
        let definition29 = root.definitions[i];
        if (definedTypes.indexOf(definition29.name) !== -1) {
          error("The type " + quote(definition29.name) + " is defined twice", definition29.line, definition29.column);
        }
        if (reservedNames.indexOf(definition29.name) !== -1) {
          error("The type name " + quote(definition29.name) + " is reserved", definition29.line, definition29.column);
        }
        definedTypes.push(definition29.name);
        definitions[definition29.name] = definition29;
      }
      for (let i = 0; i < root.definitions.length; i++) {
        let definition29 = root.definitions[i];
        let fields = definition29.fields;
        if (definition29.kind === "ENUM" || fields.length === 0) {
          continue;
        }
        for (let j = 0; j < fields.length; j++) {
          let field = fields[j];
          if (definedTypes.indexOf(field.type) === -1) {
            error("The type " + quote(field.type) + " is not defined for field " + quote(field.name), field.line, field.column);
          }
        }
        let values = [];
        for (let j = 0; j < fields.length; j++) {
          let field = fields[j];
          if (values.indexOf(field.value) !== -1) {
            error("The id for field " + quote(field.name) + " is used twice", field.line, field.column);
          }
          if (field.value <= 0) {
            error("The id for field " + quote(field.name) + " must be positive", field.line, field.column);
          }
          if (field.value > fields.length) {
            error("The id for field " + quote(field.name) + " cannot be larger than " + fields.length, field.line, field.column);
          }
          values.push(field.value);
        }
      }
      let state = {};
      let check = (name) => {
        let definition29 = definitions[name];
        if (definition29 && definition29.kind === "STRUCT") {
          if (state[name] === 1) {
            error("Recursive nesting of " + quote(name) + " is not allowed", definition29.line, definition29.column);
          }
          if (state[name] !== 2 && definition29) {
            state[name] = 1;
            let fields = definition29.fields;
            for (let i = 0; i < fields.length; i++) {
              let field = fields[i];
              if (!field.isArray) {
                check(field.type);
              }
            }
            state[name] = 2;
          }
        }
        return true;
      };
      for (let i = 0; i < root.definitions.length; i++) {
        check(root.definitions[i].name);
      }
    }
    function parseSchema(text2) {
      let schema = parse5(tokenize2(text2));
      verify(schema);
      return schema;
    }
    function prettyPrintSchema(schema) {
      let definitions = schema.definitions;
      let text2 = "";
      if (schema.package !== null) {
        text2 += "package " + schema.package + ";\n";
      }
      for (let i = 0; i < definitions.length; i++) {
        let definition29 = definitions[i];
        if (i > 0 || schema.package !== null)
          text2 += "\n";
        text2 += definition29.kind.toLowerCase() + " " + definition29.name + " {\n";
        for (let j = 0; j < definition29.fields.length; j++) {
          let field = definition29.fields[j];
          text2 += "  ";
          if (definition29.kind !== "ENUM") {
            text2 += field.type;
            if (field.isArray) {
              text2 += "[]";
            }
            text2 += " ";
          }
          text2 += field.name;
          if (definition29.kind !== "STRUCT") {
            text2 += " = " + field.value;
          }
          if (field.isDeprecated) {
            text2 += " [deprecated]";
          }
          text2 += ";\n";
        }
        text2 += "}\n";
      }
      return text2;
    }
  }
});

// extensions/studio-design.ts
import { existsSync as existsSync3, mkdirSync as mkdirSync6, readFileSync as readFileSync5, writeFileSync as writeFileSync4 } from "node:fs";
import { createHash as createHash5 } from "node:crypto";
import { extname as extname2, isAbsolute as isAbsolute4, join as join6, resolve as resolve4 } from "node:path";

// vendor/openpaper-core/src/styles/css.ts
var UNITLESS = /* @__PURE__ */ new Set([
  "animationIterationCount",
  "aspectRatio",
  "borderImageOutset",
  "borderImageSlice",
  "borderImageWidth",
  "columnCount",
  "columns",
  "flex",
  "flexGrow",
  "flexShrink",
  "fontWeight",
  "gridArea",
  "gridColumn",
  "gridColumnEnd",
  "gridColumnStart",
  "gridRow",
  "gridRowEnd",
  "gridRowStart",
  "lineClamp",
  "lineHeight",
  "opacity",
  "order",
  "orphans",
  "scale",
  "tabSize",
  "widows",
  "zIndex",
  "zoom",
  "fillOpacity",
  "floodOpacity",
  "stopOpacity",
  "strokeDasharray",
  "strokeDashoffset",
  "strokeMiterlimit",
  "strokeOpacity",
  "strokeWidth"
]);
function isCustomProperty(name) {
  return name.startsWith("--");
}
function toCamelCase(prop) {
  const p4 = prop.trim();
  if (isCustomProperty(p4)) return p4;
  const lower = p4.toLowerCase();
  if (lower.startsWith("-ms-")) return "ms" + camelTail(lower.slice(3));
  if (lower.startsWith("-")) return camelTail(lower.slice(1), true);
  return camelTail(lower);
}
function camelTail(s, capitalizeFirst = false) {
  const out = s.replace(/-([a-z0-9])/g, (_, c2) => c2.toUpperCase());
  return capitalizeFirst ? out.charAt(0).toUpperCase() + out.slice(1) : out;
}
function toKebabCase(prop) {
  if (isCustomProperty(prop)) return prop;
  if (prop.includes("-")) return prop.toLowerCase();
  let out = prop.replace(/[A-Z]/g, (c2) => "-" + c2.toLowerCase());
  if (/^(webkit|moz|o)-/.test(out) && /^[A-Z]/.test(prop)) out = "-" + out;
  if (out.startsWith("ms-")) out = "-" + out;
  return out;
}
function splitDeclarations(text2) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = "";
  for (let i = 0; i < text2.length; i++) {
    const ch = text2[i];
    if (quote) {
      current += ch;
      if (ch === "\\" && i + 1 < text2.length) {
        current += text2[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "/" && text2[i + 1] === "*") {
      const end = text2.indexOf("*/", i + 2);
      i = end === -1 ? text2.length : end + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === ";" && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}
function declarationColon(decl) {
  let quote = null;
  for (let i = 0; i < decl.length; i++) {
    const ch = decl[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ":") return i;
  }
  return -1;
}
function parseDeclarations(text2) {
  const out = [];
  if (!text2) return out;
  for (const decl of splitDeclarations(text2)) {
    const colon = declarationColon(decl);
    if (colon <= 0) continue;
    const name = decl.slice(0, colon).trim();
    const raw = decl.slice(colon + 1).trim();
    if (!name || !raw) continue;
    const value = raw.replace(/\s*!important\s*$/i, "").trim();
    if (!value) continue;
    out.push({ prop: toCamelCase(name), value, important: value !== raw });
  }
  return out;
}
function parseInlineStyle(text2) {
  const out = {};
  for (const d of parseDeclarations(text2)) {
    const longhands = d.prop === "font" ? expandFont(d.value) : null;
    if (longhands) Object.assign(out, longhands);
    else out[d.prop] = d.value;
  }
  return out;
}
var FONT_SIZE = /^(\d*\.?\d+(px|em|rem|%|pt|vw|vh|vmin|vmax|ch|ex|cqw|cqh)|0|xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger|(calc|clamp|min|max|var)\(.*\))$/i;
var FONT_WEIGHT = /^(normal|bold|bolder|lighter|[1-9]00)$/i;
function expandFont(value) {
  const text2 = value.replace(/\s*\/\s*/g, "/");
  const matches = [...text2.matchAll(/"[^"]*"|'[^']*'|[^\s"']+\([^)]*\)|[^\s"']+/g)];
  const tokens = matches.map((m) => m[0]);
  const i = tokens.findIndex((t) => FONT_SIZE.test(t.split("/")[0]));
  if (i < 0 || i === tokens.length - 1) return null;
  const out = { fontStyle: "normal", fontWeight: "400" };
  for (const t of tokens.slice(0, i)) {
    if (/^(italic|oblique)$/i.test(t)) out.fontStyle = t;
    else if (FONT_WEIGHT.test(t)) out.fontWeight = t.toLowerCase() === "bold" ? "700" : t;
    else if (/^small-caps$/i.test(t)) out.fontVariant = t;
    else if (!/^normal$/i.test(t) && !/condensed|expanded/i.test(t)) return null;
  }
  const [size, lineHeight] = tokens[i].split("/");
  out.fontSize = size;
  out.lineHeight = lineHeight || "normal";
  out.fontFamily = text2.slice(matches[i].index + tokens[i].length).trim();
  return out;
}
function normalizeStyleValue(prop, value) {
  if (value === null || value === void 0) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    if (isCustomProperty(prop) || UNITLESS.has(prop) || value === 0) return String(value);
    return `${value}px`;
  }
  if (typeof value === "boolean") return null;
  const s = String(value).replace(/\s*!important\s*$/i, "").trim();
  return s === "" ? null : s;
}
function styleMapToCss(styles, separator = " ") {
  return Object.entries(styles).filter(([, v]) => v !== "" && v !== void 0 && v !== null).map(([k4, v]) => `${toKebabCase(k4)}: ${v};`).join(separator);
}
function parseLength(value) {
  if (value == null) return null;
  const m = /^\s*(-?\d*\.?\d+(?:e-?\d+)?)\s*([a-z%]*)\s*$/i.exec(String(value));
  if (!m) return null;
  return { value: Number(m[1]), unit: (m[2] || "").toLowerCase() };
}
function pxValue(value) {
  const len = parseLength(value);
  if (!len) return null;
  if (len.unit === "px" || len.unit === "" && len.value === 0) return len.value;
  return null;
}
function cssUrls(value) {
  const urls = [];
  const re = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/g;
  let m;
  while (m = re.exec(value)) {
    const u = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (u) urls.push(u);
  }
  return urls;
}

// vendor/openpaper-core/src/model/layout.ts
var FREEFORM_DISPLAY = "*";
function isFreeform(node) {
  return node.component === "PageRoot" || node.styles.display === FREEFORM_DISPLAY;
}
function parentKindOf(parent) {
  if (!parent) return "none";
  if (parent.component === "PageRoot") return "root";
  return isFreeform(parent) ? "freeform" : "flow";
}

// vendor/openpaper-core/src/styles/normalize.ts
var INHERITED_TEXT_PROPS = [
  "fontFamily",
  "fontFeatureSettings",
  "fontSize",
  "fontStyle",
  "fontVariant",
  "fontVariantCaps",
  "fontVariantNumeric",
  "fontVariantLigatures",
  "fontWeight",
  "letterSpacing",
  "lineHeight",
  "overflowWrap",
  "wordWrap",
  "textAlign",
  "textOverflow",
  "textShadow",
  "textTransform",
  "textWrap",
  "textWrapMode",
  "textWrapStyle",
  "wordBreak",
  "WebkitTextStroke",
  "WebkitTextStrokeColor",
  "WebkitTextStrokeWidth",
  "paintOrder",
  "color",
  "WebkitTextFillColor",
  "fontStretch",
  "hyphens",
  "textIndent",
  "wordSpacing"
];
var TEXT_ONLY_PROPS = /* @__PURE__ */ new Set([
  "color",
  "fontFamily",
  "fontSize",
  "fontStyle",
  "fontWeight",
  "fontVariant",
  "fontVariantCaps",
  "fontVariantNumeric",
  "fontVariantLigatures",
  "fontFeatureSettings",
  "fontStretch",
  "letterSpacing",
  "lineHeight",
  "overflowWrap",
  "wordWrap",
  "textOverflow",
  "textShadow",
  "textTransform",
  "textWrap",
  "textWrapMode",
  "textWrapStyle",
  "wordBreak",
  "WebkitTextStroke",
  "WebkitTextStrokeColor",
  "WebkitTextStrokeWidth",
  "WebkitTextFillColor",
  "textDecoration",
  "textDecorationLine",
  "textDecorationColor",
  "textDecorationStyle",
  "textDecorationThickness",
  "textUnderlineOffset",
  "textIndent",
  "wordSpacing",
  "hyphens"
]);
var DROPPED_PROPS = /* @__PURE__ */ new Set([
  "boxSizing",
  "textSizeAdjust",
  "WebkitTextSizeAdjust",
  "MozOsxFontSmoothing",
  "WebkitFontSmoothing",
  "cursor",
  "pointerEvents",
  "userSelect",
  "WebkitUserSelect",
  "touchAction",
  "willChange",
  "caretColor",
  "scrollBehavior",
  "scrollbarWidth",
  "scrollbarColor",
  "scrollbarGutter",
  "scrollPadding",
  "scrollMargin",
  "scrollSnapType",
  "scrollSnapAlign",
  "WebkitTapHighlightColor",
  "WebkitUserDrag",
  "listStyle",
  "listStyleType",
  "listStylePosition",
  "listStyleImage",
  "content",
  "resize",
  "outlineOffset",
  "appRegion",
  "WebkitAppRegion"
]);
var INITIAL_VALUES = {
  display: ["block"],
  position: ["static"],
  flexDirection: ["row"],
  flexWrap: ["nowrap"],
  flexGrow: ["0"],
  flexShrink: ["1"],
  flexBasis: ["auto"],
  alignItems: ["stretch", "normal"],
  alignContent: ["normal"],
  justifyContent: ["normal"],
  justifyItems: ["normal", "legacy"],
  alignSelf: ["auto"],
  justifySelf: ["auto"],
  width: ["auto"],
  height: ["auto"],
  minWidth: ["auto"],
  minHeight: ["auto"],
  maxWidth: ["none"],
  maxHeight: ["none"],
  margin: ["0", "0px"],
  marginTop: ["0", "0px"],
  marginRight: ["0", "0px"],
  marginBottom: ["0", "0px"],
  marginLeft: ["0", "0px"],
  padding: ["0", "0px"],
  gap: ["0", "0px", "normal"],
  rowGap: ["0", "0px", "normal"],
  columnGap: ["0", "0px", "normal"],
  opacity: ["1"],
  zIndex: ["auto"],
  order: ["0"],
  top: ["auto"],
  right: ["auto"],
  bottom: ["auto"],
  left: ["auto"],
  inset: ["auto"],
  overflowWrap: ["normal"],
  whiteSpace: ["normal"],
  wordBreak: ["normal"],
  verticalAlign: ["baseline"],
  visibility: ["visible"],
  mixBlendMode: ["normal"],
  objectFit: ["fill"],
  aspectRatio: ["auto"],
  borderRadius: ["0", "0px"],
  textTransform: ["none"],
  textIndent: ["0", "0px"],
  letterSpacing: ["normal"],
  lineHeight: ["normal"],
  fontStyle: ["normal"],
  textDecoration: ["none"],
  textDecorationLine: ["none"],
  boxShadow: ["none"],
  textShadow: ["none"],
  filter: ["none"],
  backdropFilter: ["none"],
  transform: ["none"],
  rotate: ["none", "0deg", "0"],
  translate: ["none"],
  scale: ["none"],
  float: ["none"],
  clear: ["none"],
  backgroundImage: ["none"],
  backgroundColor: ["transparent", "rgba(0, 0, 0, 0)"],
  animation: ["none"],
  animationName: ["none"],
  transition: ["none"],
  outline: ["none"],
  border: ["none", "0", "0px"],
  borderStyle: ["none"],
  tableLayout: ["auto"]
};
var FLEX_PARENT = /^(inline-)?flex$/;
var GRID_PARENT = /^(inline-)?grid$/;
function isFlexLike(display) {
  return !!display && FLEX_PARENT.test(display);
}
function isGridLike(display) {
  return !!display && GRID_PARENT.test(display);
}
function normalizeNodeStyles(input, ctx) {
  const s = {};
  for (const [k4, raw] of Object.entries(input)) {
    if (k4.startsWith("--")) continue;
    const v = raw.trim();
    if (!v || DROPPED_PROPS.has(k4)) continue;
    s[k4] = v;
  }
  if (s.wordWrap && !s.overflowWrap) s.overflowWrap = s.wordWrap;
  delete s.wordWrap;
  if (s.wordBreak === "break-word") {
    s.wordBreak = "normal";
    s.overflowWrap = "anywhere";
  }
  if (s.position === "sticky") {
    s.position = "relative";
    delete s.top;
    delete s.right;
    delete s.bottom;
    delete s.left;
    delete s.inset;
  }
  for (const key of ["overflow", "overflowX", "overflowY"]) {
    const v = s[key];
    if (!v) continue;
    if (/^(hidden|clip|scroll|auto)(\s|$)/.test(v)) s[key] = "clip";
    else if (/^visible/.test(v)) s[key] = "visible";
  }
  if (s.overflowX && s.overflowX === s.overflowY) {
    s.overflow = s.overflowX;
    delete s.overflowX;
    delete s.overflowY;
  }
  if (!ctx.isText) {
    for (const prop of TEXT_ONLY_PROPS) {
      if (prop === "color" && ctx.isSvg) continue;
      delete s[prop];
    }
    if (s.display === "inline") s.display = ctx.isReplaced ? "inline-block" : "block";
    if (s.textWrapMode === "nowrap") {
      s.whiteSpace = "nowrap";
      delete s.textWrapMode;
    }
  } else {
    if (s.textWrapMode === "nowrap" && !s.width) {
      s.width = "max-content";
      delete s.textWrapMode;
    }
    if (s.WebkitTextFillColor && !s.color) s.color = s.WebkitTextFillColor;
    if (s.WebkitTextFillColor === s.color) delete s.WebkitTextFillColor;
  }
  if (s.backgroundClip === "text" || s.WebkitBackgroundClip === "text") {
  }
  for (const [k4, values] of Object.entries(INITIAL_VALUES)) {
    if (s[k4] !== void 0 && values.includes(s[k4])) delete s[k4];
  }
  return s;
}
function stripInertStyles(styles, parentDisplay, isText3) {
  const removed = [];
  const drop = (k4) => {
    if (styles[k4] !== void 0) {
      delete styles[k4];
      removed.push(k4);
    }
  };
  const own = styles.display;
  const absolute = styles.position === "absolute" || styles.position === "fixed";
  const parentFlex = isFlexLike(parentDisplay);
  const parentGrid = isGridLike(parentDisplay);
  if (!parentFlex) {
    if (styles.flexShrink === "0") drop("flexShrink");
    drop("flexGrow");
    drop("flexBasis");
    drop("flex");
  }
  if (!parentFlex && !parentGrid) {
    drop("alignSelf");
    drop("order");
    if (styles.minWidth === "0" || styles.minWidth === "0px") drop("minWidth");
    if (styles.minHeight === "0" || styles.minHeight === "0px") drop("minHeight");
    drop("zIndex");
  }
  if (!parentGrid) {
    for (const k4 of ["gridColumn", "gridColumnStart", "gridColumnEnd", "gridRow", "gridRowStart", "gridRowEnd", "gridArea"]) drop(k4);
  }
  if (parentFlex || parentDisplay === FREEFORM_DISPLAY || absolute) drop("justifySelf");
  if (absolute) drop("alignSelf");
  if (!isFlexLike(own)) {
    drop("flexDirection");
    drop("flexWrap");
  }
  if (!isFlexLike(own) && !isGridLike(own) && !isText3) {
    drop("justifyContent");
    drop("alignItems");
  }
  if (styles.position === "relative" && !["top", "right", "bottom", "left", "inset"].some((k4) => styles[k4] !== void 0)) {
    drop("position");
  }
  if (!isFlexLike(own) && !isGridLike(own)) {
    drop("gap");
    drop("rowGap");
    drop("columnGap");
  }
  if ((isFlexLike(own) || isGridLike(own)) && !isText3 && styles.whiteSpace === "nowrap") drop("whiteSpace");
  if (styles.verticalAlign !== void 0 && (!["inline", "inline-block", "table-cell"].includes(own ?? "") || parentFlex || parentGrid || absolute || styles.float)) {
    drop("verticalAlign");
  }
  return removed;
}
function hasBoxStyles(s) {
  const nonZero = (v) => !!v && !/^(0|0px|none|transparent)(\s+(0|0px))*$/.test(v.trim());
  if (["padding", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "paddingBlock", "paddingInline"].some((k4) => nonZero(s[k4]))) {
    return true;
  }
  if (s.border && !/^(none|0)/.test(s.border)) return true;
  if (["borderWidth", "borderTop", "borderRight", "borderBottom", "borderLeft"].some((k4) => nonZero(s[k4]))) return true;
  if (s.outline && !/^(none|0)/.test(s.outline)) return true;
  if (nonZero(s.boxShadow)) return true;
  const clipText = s.backgroundClip === "text" || s.WebkitBackgroundClip === "text";
  if (!clipText && (nonZero(s.backgroundColor) || nonZero(s.backgroundImage) || nonZero(s.background))) return true;
  return false;
}

// vendor/openpaper-core/src/shaders/presets.generated.ts
var SHADER_PRESETS = {
  ColorPanels: [
    { "name": "Default", "params": { "fit": "contain", "scale": 0.8, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "colors": ["#ff9d00", "#fd4f30", "#809bff", "#6d2eff", "#333aff", "#f15cff", "#ffd557"], "colorBack": "#000000", "angle1": 0, "angle2": 0, "length": 1.1, "edges": false, "blur": 0, "fadeIn": 1, "fadeOut": 0.3, "gradient": 0, "density": 3 } },
    { "name": "Glass", "params": { "fit": "contain", "scale": 1, "rotation": 112, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colors": ["#00cfff", "#ff2d55", "#34c759", "#af52de"], "colorBack": "#ffffff00", "angle1": 0.3, "angle2": 0.3, "length": 1, "edges": true, "blur": 0.25, "fadeIn": 0.85, "fadeOut": 0.3, "gradient": 0, "density": 1.6 } },
    { "name": "Gradient", "params": { "fit": "contain", "scale": 1.72, "rotation": 270, "offsetX": 0.18, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "colors": ["#f2ff00", "#00000000", "#00000000", "#5a0283", "#005eff"], "colorBack": "#8ffff2", "angle1": 0.4, "angle2": 0.4, "length": 3, "edges": false, "blur": 0.5, "fadeIn": 1, "fadeOut": 0.39, "gradient": 0.78, "density": 1.65 } },
    { "name": "Opening", "params": { "fit": "contain", "scale": 2.32, "rotation": 360, "offsetX": -0.3, "offsetY": 0.6, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 2, "frame": 0, "colors": ["#00ffff"], "colorBack": "#570044", "angle1": -1, "angle2": -1, "length": 0.52, "edges": false, "blur": 0, "fadeIn": 0, "fadeOut": 1, "gradient": 0, "density": 2.21 } }
  ],
  Dithering: [
    { "name": "Default", "params": { "fit": "none", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#000000", "colorFront": "#00b2ff", "shape": "sphere", "type": "4x4", "size": 2 } },
    { "name": "Warp", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#301c2a", "colorFront": "#56ae6c", "shape": "warp", "type": "4x4", "size": 2.5 } },
    { "name": "Sine Wave", "params": { "fit": "none", "scale": 1.2, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#730d54", "colorFront": "#00becc", "shape": "wave", "type": "4x4", "size": 11 } },
    { "name": "Ripple", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#603520", "colorFront": "#c67953", "shape": "ripple", "type": "2x2", "size": 3 } },
    { "name": "Bugs", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#000000", "colorFront": "#008000", "shape": "dots", "type": "random", "size": 9 } },
    { "name": "Swirl", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#00000000", "colorFront": "#47a8e1", "shape": "swirl", "type": "8x8", "size": 2 } }
  ],
  DotGrid: [
    { "name": "Default", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorBack": "#000000", "colorFill": "#ffffff", "colorStroke": "#ffaa00", "size": 2, "gapX": 32, "gapY": 32, "strokeWidth": 0, "sizeRange": 0, "opacityRange": 0, "shape": "circle" } },
    { "name": "Triangles", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorBack": "#ffffff", "colorFill": "#ffffff", "colorStroke": "#808080", "size": 5, "gapX": 32, "gapY": 32, "strokeWidth": 1, "sizeRange": 0, "opacityRange": 0, "shape": "triangle" } },
    { "name": "Tree line", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorBack": "#f4fce7", "colorFill": "#052e19", "colorStroke": "#000000", "size": 8, "gapX": 20, "gapY": 90, "strokeWidth": 0, "sizeRange": 1, "opacityRange": 0.6, "shape": "circle" } },
    { "name": "Wallpaper", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorBack": "#204030", "colorFill": "#000000", "colorStroke": "#bd955b", "size": 9, "gapX": 32, "gapY": 32, "strokeWidth": 1, "sizeRange": 0, "opacityRange": 0, "shape": "diamond" } }
  ],
  DotOrbit: [
    { "name": "Default", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1.5, "frame": 0, "colorBack": "#000000", "colors": ["#ffc96b", "#ff6200", "#ff2f00", "#421100", "#1a0000"], "size": 1, "sizeRange": 0, "spreading": 1, "stepsPerColor": 4 } },
    { "name": "Bubbles", "params": { "fit": "none", "scale": 1.64, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.4, "frame": 0, "colors": ["#D0D2D5"], "colorBack": "#989CA4", "stepsPerColor": 2, "size": 0.9, "sizeRange": 0.7, "spreading": 1 } },
    { "name": "Shine", "params": { "fit": "none", "scale": 0.4, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.1, "frame": 0, "colors": ["#ffffff", "#006aff", "#fff675"], "colorBack": "#000000", "stepsPerColor": 4, "size": 0.3, "sizeRange": 0.2, "spreading": 1 } },
    { "name": "Hallucinatory", "params": { "fit": "none", "scale": 0.5, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 5, "frame": 0, "colors": ["#000000"], "colorBack": "#ffe500", "stepsPerColor": 2, "size": 0.65, "sizeRange": 0, "spreading": 0.3 } }
  ],
  FlutedGlass: [
    { "name": "Default", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#00000000", "colorShadow": "#000000", "colorHighlight": "#ffffff", "shadows": 0.25, "size": 0.5, "angle": 0, "distortionShape": "prism", "highlights": 0.1, "shape": "lines", "distortion": 0.5, "shift": 0, "blur": 0, "edges": 0.25, "stretch": 0, "margin": 0, "marginLeft": 0, "marginRight": 0, "marginTop": 0, "marginBottom": 0, "grainMixer": 0, "grainOverlay": 0 } },
    { "name": "Abstract", "params": { "fit": "cover", "scale": 4, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#00000000", "colorShadow": "#000000", "colorHighlight": "#ffffff", "shadows": 0, "size": 0.7, "angle": 30, "distortionShape": "flat", "highlights": 0, "shape": "linesIrregular", "distortion": 1, "shift": 0, "blur": 1, "edges": 0.5, "stretch": 1, "margin": 0, "marginLeft": 0, "marginRight": 0, "marginTop": 0, "marginBottom": 0, "grainMixer": 0.1, "grainOverlay": 0.1 } },
    { "name": "Waves", "params": { "fit": "cover", "scale": 1.2, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#00000000", "colorShadow": "#000000", "colorHighlight": "#ffffff", "shadows": 0, "size": 0.9, "angle": 0, "distortionShape": "contour", "highlights": 0, "shape": "wave", "distortion": 0.5, "shift": 0, "blur": 0.1, "edges": 0.5, "stretch": 1, "margin": 0, "marginLeft": 0, "marginRight": 0, "marginTop": 0, "marginBottom": 0, "grainMixer": 0, "grainOverlay": 0.05 } },
    { "name": "Folds", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#00000000", "colorShadow": "#000000", "colorHighlight": "#ffffff", "shadows": 0.4, "size": 0.4, "angle": 0, "distortionShape": "cascade", "highlights": 0, "shape": "lines", "distortion": 0.75, "shift": 0, "blur": 0.25, "edges": 0.5, "stretch": 0, "margin": 0.1, "marginLeft": 0.1, "marginRight": 0.1, "marginTop": 0.1, "marginBottom": 0.1, "grainMixer": 0, "grainOverlay": 0 } }
  ],
  GemSmoke: [
    { "name": "Default", "params": { "fit": "contain", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#f0efea", "colorInner": "#fafaf5", "colors": ["#333333", "#e7e6df"], "outerGlow": 0.55, "innerGlow": 1, "innerDistortion": 0.8, "outerDistortion": 0.6, "offset": 0, "angle": 0, "size": 0.8, "shape": "diamond" } },
    { "name": "Fire", "params": { "fit": "contain", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#000000", "colorInner": "#000000", "colors": ["#fe5b16", "#f7ff61", "#ffffff"], "outerGlow": 1, "innerGlow": 0.65, "innerDistortion": 0.6, "outerDistortion": 0.8, "offset": 0, "angle": 0, "size": 0.8, "shape": "diamond" } },
    { "name": "Fluorescent", "params": { "fit": "contain", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#000000", "colorInner": "#000000", "colors": ["#2fb64c", "#cdff61", "#ffffff"], "outerGlow": 0, "innerGlow": 1, "innerDistortion": 1, "outerDistortion": 0.8, "offset": 0, "angle": 0, "size": 0.8, "shape": "diamond" } },
    { "name": "Infrared", "params": { "fit": "contain", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "colorBack": "#cd28dc", "colorInner": "#00000000", "colors": ["#ff9900", "#fff67a", "#dcff52", "#00ffbb", "#0077ff"], "outerGlow": 1, "innerGlow": 1, "innerDistortion": 1, "outerDistortion": 1, "offset": 0.2, "angle": 0, "size": 1, "shape": "diamond" } }
  ],
  GodRays: [
    { "name": "Default", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": -0.55, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorBack": "#000000", "colorBloom": "#0000ff", "colors": ["#a600ff6e", "#6200fff0", "#ffffff", "#33fff5"], "density": 0.3, "spotty": 0.3, "midIntensity": 0.4, "midSize": 0.2, "intensity": 0.8, "bloom": 0.4, "speed": 0.75, "frame": 0 } },
    { "name": "Warp", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorBack": "#000000", "colorBloom": "#222288", "colors": ["#ff47d4", "#ff8c00", "#ffffff"], "density": 0.45, "spotty": 0.15, "midIntensity": 0.4, "midSize": 0.33, "intensity": 0.79, "bloom": 0.4, "speed": 2, "frame": 0 } },
    { "name": "Linear", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0.2, "offsetY": -0.8, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorBack": "#000000", "colorBloom": "#eeeeee", "colors": ["#ffffff1f", "#ffffff3d", "#ffffff29"], "density": 0.41, "spotty": 0.25, "midSize": 0.1, "midIntensity": 0.75, "intensity": 0.79, "bloom": 1, "speed": 0.5, "frame": 0 } },
    { "name": "Ether", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": -0.6, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorBack": "#090f1d", "colorBloom": "#ffffff", "colors": ["#148effa6", "#c4dffebe", "#232a47"], "density": 0.03, "spotty": 0.77, "midSize": 0.1, "midIntensity": 0.6, "intensity": 0.6, "bloom": 0.6, "speed": 1, "frame": 0 } }
  ],
  GrainGradient: [
    { "name": "Default", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#000000", "colors": ["#7300ff", "#eba8ff", "#00bfff", "#2a00ff"], "softness": 0.5, "intensity": 0.5, "noise": 0.25, "shape": "corners" } },
    { "name": "Wave", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#000a0f", "colors": ["#c4730b", "#bdad5f", "#d8ccc7"], "softness": 0.7, "intensity": 0.15, "noise": 0.5, "shape": "wave" } },
    { "name": "Dots", "params": { "fit": "none", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#0a0000", "colors": ["#6f0000", "#0080ff", "#f2ebc9", "#33cc33"], "softness": 1, "intensity": 1, "noise": 0.7, "shape": "dots" } },
    { "name": "Truchet", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#0a0000", "colors": ["#6f2200", "#eabb7c", "#39b523"], "softness": 0, "intensity": 0.2, "noise": 1, "shape": "truchet" } },
    { "name": "Ripple", "params": { "fit": "contain", "scale": 0.5, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#140a00", "colors": ["#6f2d00", "#88ddae", "#2c0b1d"], "softness": 0.5, "intensity": 0.5, "noise": 0.5, "shape": "ripple" } },
    { "name": "Blob", "params": { "fit": "contain", "scale": 1.3, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#0f0e18", "colors": ["#3e6172", "#a49b74", "#568c50"], "softness": 0, "intensity": 0.15, "noise": 0.5, "shape": "blob" } }
  ],
  HalftoneCmyk: [
    { "name": "Default", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#fbfaf5", "colorC": "#00b4ff", "colorM": "#fc519f", "colorY": "#ffd800", "colorK": "#231f20", "size": 0.2, "contrast": 1, "softness": 1, "grainSize": 0.5, "grainMixer": 0, "grainOverlay": 0, "gridNoise": 0.2, "floodC": 0.15, "floodM": 0, "floodY": 0, "floodK": 0, "gainC": 0.3, "gainM": 0, "gainY": 0.2, "gainK": 0, "type": "ink" } },
    { "name": "Drops", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#eeefd7", "colorC": "#00b2ff", "colorM": "#fc4f4f", "colorY": "#ffd900", "colorK": "#231f20", "size": 0.88, "contrast": 1.15, "softness": 0, "grainSize": 0.01, "grainMixer": 0.05, "grainOverlay": 0.25, "gridNoise": 0.5, "floodC": 0.15, "floodM": 0, "floodY": 0, "floodK": 0, "gainC": 1, "gainM": 0.44, "gainY": -1, "gainK": 0, "type": "ink" } },
    { "name": "Newspaper", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#f2f1e8", "colorC": "#7a7a75", "colorM": "#7a7a75", "colorY": "#7a7a75", "colorK": "#231f20", "size": 0.01, "contrast": 2, "softness": 0.2, "grainSize": 0, "grainMixer": 0, "grainOverlay": 0.2, "gridNoise": 0.6, "floodC": 0, "floodM": 0, "floodY": 0, "floodK": 0.1, "gainC": -0.17, "gainM": -0.45, "gainY": -0.45, "gainK": 0, "type": "dots" } },
    { "name": "Vintage", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#fffaf0", "colorC": "#59afc5", "colorM": "#d8697c", "colorY": "#fad85c", "colorK": "#2d2824", "size": 0.2, "contrast": 1.25, "softness": 0.4, "grainSize": 0.5, "grainMixer": 0.15, "grainOverlay": 0.1, "gridNoise": 0.45, "floodC": 0.15, "floodM": 0, "floodY": 0, "floodK": 0, "gainC": 0.3, "gainM": 0, "gainY": 0.2, "gainK": 0, "type": "sharp" } }
  ],
  HalftoneDots: [
    { "name": "Default", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#f2f1e8", "colorFront": "#2b2b2b", "size": 0.5, "radius": 1.25, "contrast": 0.4, "originalColors": false, "inverted": false, "grainMixer": 0.2, "grainOverlay": 0.2, "grainSize": 0.5, "grid": "hex", "type": "gooey" } },
    { "name": "LED screen", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#000000", "colorFront": "#29ff7b", "size": 0.5, "radius": 1.5, "contrast": 0.3, "originalColors": false, "inverted": false, "grainMixer": 0, "grainOverlay": 0, "grainSize": 0.5, "grid": "square", "type": "soft" } },
    { "name": "Mosaic", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#000000", "colorFront": "#b2aeae", "size": 0.6, "radius": 2, "contrast": 0.01, "originalColors": true, "inverted": false, "grainMixer": 0, "grainOverlay": 0, "grainSize": 0.5, "grid": "hex", "type": "classic" } },
    { "name": "Round and square", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#141414", "colorFront": "#ff8000", "size": 0.8, "radius": 1, "contrast": 1, "originalColors": false, "inverted": true, "grainMixer": 0.05, "grainOverlay": 0.3, "grainSize": 0.5, "grid": "square", "type": "holes" } }
  ],
  Heatmap: [
    { "name": "Default", "params": { "fit": "contain", "scale": 0.75, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "contour": 0.5, "angle": 0, "noise": 0, "innerGlow": 0.5, "outerGlow": 0.5, "colorBack": "#000000", "colors": ["#11206a", "#1f3ba2", "#2f63e7", "#6bd7ff", "#ffe679", "#ff991e", "#ff4c00"] } },
    { "name": "Sepia", "params": { "fit": "contain", "scale": 0.75, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "contour": 0.5, "angle": 0, "noise": 0.75, "innerGlow": 0.5, "outerGlow": 0.5, "colorBack": "#000000", "colors": ["#997F45", "#ffffff"] } }
  ],
  ImageDithering: [
    { "name": "Default", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorFront": "#94ffaf", "colorBack": "#000c38", "colorHighlight": "#eaff94", "type": "8x8", "size": 2, "colorSteps": 2, "originalColors": false, "inverted": false } },
    { "name": "Noise", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorFront": "#a2997c", "colorBack": "#000000", "colorHighlight": "#ededed", "type": "random", "size": 1, "colorSteps": 1, "originalColors": false, "inverted": false } },
    { "name": "Retro", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorFront": "#eeeeee", "colorBack": "#5452ff", "colorHighlight": "#eeeeee", "type": "2x2", "size": 3, "colorSteps": 1, "originalColors": true, "inverted": false } },
    { "name": "Natural", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorFront": "#ffffff", "colorBack": "#000000", "colorHighlight": "#ffffff", "type": "8x8", "size": 2, "colorSteps": 5, "originalColors": true, "inverted": false } }
  ],
  LensDistortion: [
    { "name": "Default", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "spread": 0.6, "bias": 1, "angle": 0, "perspective": 0.1, "count": 35, "dispersion": 1, "dispersionShift": 0, "dispersionColor": 0.6, "focusCenter": 0.8, "focusEdges": 1, "swirl": 0.35, "noise": 0, "noiseFrequency": 0.25, "noiseOffset": 0, "lensBulge": 0, "lensCircle": 0, "grainMixer": 0, "grainOverlay": 0, "imageX": 0, "imageY": 0 } },
    { "name": "Fisheye", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "spread": 0.7, "bias": 1, "angle": 0, "perspective": 0.75, "count": 15, "dispersion": 1, "dispersionShift": 0, "dispersionColor": 0.7, "focusCenter": 0.9, "focusEdges": 1, "swirl": 1, "noise": 0, "noiseFrequency": 0.25, "noiseOffset": 0, "lensBulge": 0.95, "lensCircle": 1, "grainMixer": 0.5, "grainOverlay": 0, "imageX": 0, "imageY": 0 } },
    { "name": "Duotone", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "spread": 0.1, "bias": 0, "angle": 0, "perspective": 0, "count": 2, "dispersion": 1, "dispersionShift": 0, "dispersionColor": 0.1, "focusCenter": 0, "focusEdges": 0, "swirl": 0, "noise": 0, "noiseFrequency": 0.25, "noiseOffset": 0, "lensBulge": 0, "lensCircle": 0, "grainMixer": 0.1, "grainOverlay": 0.3, "imageX": 0, "imageY": 0 } },
    { "name": "Smoke", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "spread": 0.65, "bias": -1, "angle": 0, "perspective": 0.4, "count": 50, "dispersion": 0, "dispersionShift": 0, "dispersionColor": 0.31, "focusCenter": 0, "focusEdges": 0.6, "swirl": 0, "noise": 1, "noiseFrequency": 0.35, "noiseOffset": 0.3, "lensBulge": 0, "lensCircle": 0, "grainMixer": 0, "grainOverlay": 0, "imageX": 0, "imageY": 0 } }
  ],
  LiquidMetal: [
    { "name": "Default", "params": { "fit": "contain", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#AAAAAC", "colorTint": "#ffffff", "distortion": 0.07, "repetition": 2, "shiftRed": 0.3, "shiftBlue": 0.3, "contour": 0.4, "softness": 0.1, "angle": 70, "shape": "diamond" } },
    { "name": "Noir", "params": { "fit": "contain", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#000000", "colorTint": "#606060", "softness": 0.45, "repetition": 1.5, "shiftRed": 0, "shiftBlue": 0, "distortion": 0, "contour": 0, "angle": 90, "shape": "diamond" } },
    { "name": "Backdrop", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#AAAAAC", "colorTint": "#ffffff", "softness": 0.05, "repetition": 1.5, "shiftRed": 0.3, "shiftBlue": 0.3, "distortion": 0.1, "contour": 0.4, "shape": "none", "angle": 90 } },
    { "name": "Stripes", "params": { "fit": "contain", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#000000", "colorTint": "#2c5d72", "softness": 0.8, "repetition": 6, "shiftRed": 1, "shiftBlue": -1, "distortion": 0.4, "contour": 0.4, "shape": "circle", "angle": 0 } }
  ],
  MeshGradient: [
    { "name": "Default", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colors": ["#e0eaff", "#241d9a", "#f75092", "#9f50d3"], "distortion": 0.8, "swirl": 0.1, "grainMixer": 0, "grainOverlay": 0 } },
    { "name": "Ink", "params": { "fit": "contain", "scale": 1, "rotation": 90, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colors": ["#ffffff", "#000000"], "distortion": 1, "swirl": 0.2, "grainMixer": 0, "grainOverlay": 0 } },
    { "name": "Purple", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.6, "frame": 0, "colors": ["#aaa7d7", "#3c2b8e"], "distortion": 1, "swirl": 1, "grainMixer": 0, "grainOverlay": 0 } },
    { "name": "Beach", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.1, "frame": 0, "colors": ["#bcecf6", "#00aaff", "#00f7ff", "#ffd447"], "distortion": 0.8, "swirl": 0.35, "grainMixer": 0, "grainOverlay": 0 } }
  ],
  Metaballs: [
    { "name": "Default", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#000000", "colors": ["#6e33cc", "#ff5500", "#ffc105", "#ffc800", "#f585ff"], "count": 10, "size": 0.83 } },
    { "name": "Ink Drops", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 2, "frame": 0, "colorBack": "#ffffff00", "colors": ["#000000"], "count": 18, "size": 0.1 } },
    { "name": "Solar", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colors": ["#ffc800", "#ff5500", "#ffc105"], "colorBack": "#102f84", "count": 7, "size": 0.75 } },
    { "name": "Background", "params": { "fit": "contain", "scale": 4, "rotation": 0, "offsetX": -0.3, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "colors": ["#ae00ff", "#00ff95", "#ffc105"], "colorBack": "#2a273f", "count": 13, "size": 0.81 } }
  ],
  NeuroNoise: [
    { "name": "Default", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorFront": "#ffffff", "colorMid": "#47a6ff", "colorBack": "#000000", "brightness": 0.05, "contrast": 0.3 } },
    { "name": "Sensation", "params": { "fit": "none", "scale": 3, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorFront": "#00c8ff", "colorMid": "#fbff00", "colorBack": "#8b42ff", "brightness": 0.19, "contrast": 0.12 } },
    { "name": "Bloodstream", "params": { "fit": "none", "scale": 0.7, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorFront": "#ff0000", "colorMid": "#ff0000", "colorBack": "#ffffff", "brightness": 0.24, "contrast": 0.17 } },
    { "name": "Ghost", "params": { "fit": "none", "scale": 0.55, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorFront": "#ffffff", "colorMid": "#000000", "colorBack": "#ffffff", "brightness": 0, "contrast": 1 } }
  ],
  PaperTexture: [
    { "name": "Default", "params": { "fit": "contain", "scale": 0.9, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#d3d2ab", "colorPaper": "#ffffff", "colorShadow": "#cccccc", "blending": 1, "distortion": 0.75, "clip": false, "angle": 300, "seed": 4, "roughness": 0.4, "roughnessSize": 0.5, "roughnessRows": 0, "fiber": 0.4, "fiberSize": 0.5, "folds": 0.5, "foldSizeX": 1, "foldSizeY": 1, "foldOffsetX": 0, "foldOffsetY": 0, "wrinkles": 1, "wrinkleSize": 0.65, "crumples": 0, "crumpleCount": 6, "drops": 0.4 } },
    { "name": "Spread", "params": { "fit": "contain", "scale": 0.9, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#ffffff00", "colorPaper": "#ffffffb5", "colorShadow": "#b3b3b3", "blending": 1, "distortion": -0.3, "clip": true, "angle": 236, "seed": 613, "roughness": 0.15, "roughnessSize": 0.25, "roughnessRows": 0, "fiber": 0.5, "fiberSize": 0.5, "folds": 1, "foldSizeX": 0.4, "foldSizeY": 0.89, "foldOffsetX": 0, "foldOffsetY": 0, "wrinkles": 0, "wrinkleSize": 0.65, "crumples": 0, "crumpleCount": 9, "drops": 0 } },
    { "name": "Creased", "params": { "fit": "contain", "scale": 0.9, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#d3d2ab", "colorPaper": "#ffffff", "colorShadow": "#b3b3b3", "blending": 1, "distortion": -0.5, "clip": false, "angle": 60, "seed": 49, "roughness": 0.4, "roughnessSize": 0.25, "roughnessRows": 0, "fiber": 0.4, "fiberSize": 0.5, "folds": 0, "foldSizeX": 0.6, "foldSizeY": 0.89, "foldOffsetX": 0.59, "foldOffsetY": 1, "wrinkles": 0, "wrinkleSize": 0.65, "crumples": 1, "crumpleCount": 4, "drops": 0 } },
    { "name": "Flat", "params": { "fit": "contain", "scale": 0.9, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#d4cdab", "colorPaper": "#ffffffa8", "colorShadow": "#b3b3b3", "blending": 1, "distortion": 0, "clip": false, "angle": 0, "seed": 455, "roughness": 1, "roughnessSize": 0.5, "roughnessRows": 0.6, "fiber": 0.7, "fiberSize": 1, "folds": 0, "foldSizeX": 0, "foldSizeY": 0.44, "foldOffsetX": 0, "foldOffsetY": 0, "wrinkles": 0, "wrinkleSize": 0, "crumples": 0, "crumpleCount": 6, "drops": 0.2 } }
  ],
  PerlinNoise: [
    { "name": "Default", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "colorBack": "#632ad5", "colorFront": "#fccff7", "proportion": 0.35, "softness": 0.1, "octaveCount": 1, "persistence": 1, "lacunarity": 1.5 } },
    { "name": "Nintendo Water", "params": { "fit": "none", "scale": 5, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.4, "frame": 0, "colorBack": "#2d69d4", "colorFront": "#d1eefc", "proportion": 0.42, "softness": 0, "octaveCount": 2, "persistence": 0.55, "lacunarity": 1.8 } },
    { "name": "Moss", "params": { "fit": "none", "scale": 6.666666666666667, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.02, "frame": 0, "colorBack": "#05ff4a", "colorFront": "#262626", "proportion": 0.65, "softness": 0.35, "octaveCount": 6, "persistence": 1, "lacunarity": 2.55 } },
    { "name": "Worms", "params": { "fit": "none", "scale": 0.9, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#ffffff00", "colorFront": "#595959", "proportion": 0.5, "softness": 0, "octaveCount": 1, "persistence": 1, "lacunarity": 1.5 } }
  ],
  PulsingBorder: [
    { "name": "Default", "params": { "fit": "contain", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#000000", "colors": ["#0dc1fd", "#d915ef", "#ff3f2ecc"], "roundness": 0.25, "thickness": 0.1, "margin": 0, "marginLeft": 0, "marginRight": 0, "marginTop": 0, "marginBottom": 0, "aspectRatio": "auto", "softness": 0.75, "intensity": 0.2, "bloom": 0.25, "spots": 4, "spotSize": 0.5, "pulse": 0.25, "smoke": 0.3, "smokeSize": 0.6 } },
    { "name": "Circle", "params": { "fit": "contain", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "aspectRatio": "square", "speed": 1, "frame": 0, "colorBack": "#000000", "colors": ["#0dc1fd", "#d915ef", "#ff3f2ecc"], "roundness": 1, "margin": 0, "marginLeft": 0, "marginRight": 0, "marginTop": 0, "marginBottom": 0, "thickness": 0, "softness": 0.75, "intensity": 0.2, "bloom": 0.45, "spots": 3, "spotSize": 0.4, "pulse": 0.5, "smoke": 1, "smokeSize": 0 } },
    { "name": "Northern lights", "params": { "fit": "contain", "scale": 1.1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.18, "frame": 0, "colors": ["#4c4794", "#774a7d", "#12694a", "#0aff78", "#4733cc"], "colorBack": "#0c182c", "roundness": 0, "thickness": 1, "softness": 1, "margin": 0, "marginLeft": 0, "marginRight": 0, "marginTop": 0, "marginBottom": 0, "aspectRatio": "auto", "intensity": 0.1, "bloom": 0.2, "spots": 4, "spotSize": 0.25, "pulse": 0, "smoke": 0.32, "smokeSize": 0.5 } },
    { "name": "Solid line", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colors": ["#81ADEC"], "colorBack": "#00000000", "roundness": 0, "thickness": 0.05, "margin": 0, "marginLeft": 0, "marginRight": 0, "marginTop": 0, "marginBottom": 0, "aspectRatio": "auto", "softness": 0, "intensity": 0, "bloom": 0.15, "spots": 4, "spotSize": 1, "pulse": 0, "smoke": 0, "smokeSize": 0 } }
  ],
  SimplexNoise: [
    { "name": "Default", "params": { "fit": "none", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "colors": ["#4449CF", "#FFD1E0", "#F94446", "#FFD36B", "#FFFFFF"], "stepsPerColor": 2, "softness": 0 } },
    { "name": "Spots", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.6, "frame": 0, "colors": ["#ff7b00", "#f9ffeb", "#320d82"], "stepsPerColor": 1, "softness": 0 } },
    { "name": "First contact", "params": { "fit": "none", "scale": 0.2, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 2, "frame": 0, "colors": ["#e8cce6", "#120d22", "#442c44", "#e6baba", "#fff5f5"], "stepsPerColor": 2, "softness": 0 } },
    { "name": "Bubblegum", "params": { "fit": "none", "scale": 1.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 2, "frame": 0, "colors": ["#ffffff", "#ff9e9e", "#5f57ff", "#00f7ff"], "stepsPerColor": 1, "softness": 1 } }
  ],
  SmokeRing: [
    { "name": "Default", "params": { "fit": "contain", "scale": 0.8, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "colorBack": "#000000", "colors": ["#ffffff"], "noiseScale": 3, "noiseIterations": 8, "radius": 0.25, "thickness": 0.65, "innerShape": 0.7 } },
    { "name": "Line", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "frame": 0, "colorBack": "#000000", "colors": ["#4540a4", "#1fe8ff"], "noiseScale": 1.1, "noiseIterations": 2, "radius": 0.38, "thickness": 0.01, "innerShape": 0.88, "speed": 4 } },
    { "name": "Solar", "params": { "fit": "contain", "scale": 2, "rotation": 0, "offsetX": 0, "offsetY": 1, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#000000", "colors": ["#ffffff", "#ffca0a", "#fc6203", "#fc620366"], "noiseScale": 2, "noiseIterations": 3, "radius": 0.4, "thickness": 0.8, "innerShape": 4 } },
    { "name": "Cloud", "params": { "fit": "contain", "scale": 2.5, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "frame": 0, "colorBack": "#81ADEC", "colors": ["#ffffff"], "noiseScale": 3, "noiseIterations": 10, "radius": 0.5, "thickness": 0.65, "innerShape": 0.85, "speed": 0.5 } }
  ],
  Spiral: [
    { "name": "Default", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorBack": "#001429", "colorFront": "#79D1FF", "density": 1, "distortion": 0, "strokeWidth": 0.5, "strokeTaper": 0, "strokeCap": 0, "noise": 0, "noiseFrequency": 0, "softness": 0, "speed": 1, "frame": 0 } },
    { "name": "Jungle", "params": { "fit": "none", "scale": 1.3, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "density": 0.5, "colorBack": "#a0ef2a", "colorFront": "#288b18", "distortion": 0, "strokeWidth": 0.5, "strokeTaper": 0, "strokeCap": 0, "noise": 1, "noiseFrequency": 0.25, "softness": 0, "speed": 0.75, "frame": 0 } },
    { "name": "Droplet", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorBack": "#effafe", "colorFront": "#bf40a0", "density": 0.9, "distortion": 0, "strokeWidth": 0.75, "strokeTaper": 0.18, "strokeCap": 1, "noise": 0.74, "noiseFrequency": 0.33, "softness": 0.02, "speed": 1, "frame": 0 } },
    { "name": "Swirl", "params": { "fit": "none", "scale": 0.45, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorBack": "#b3e6d9", "colorFront": "#1a2b4d", "density": 0.2, "distortion": 0, "strokeWidth": 0.5, "strokeTaper": 0, "strokeCap": 0, "noise": 0, "noiseFrequency": 0.3, "softness": 0.5, "speed": 1, "frame": 0 } }
  ],
  StaticMeshGradient: [
    { "name": "Default", "params": { "fit": "contain", "scale": 1, "rotation": 270, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colors": ["#ffad0a", "#6200ff", "#e2a3ff", "#ff99fd"], "positions": 2, "waveX": 1, "waveXShift": 0.6, "waveY": 1, "waveYShift": 0.21, "mixing": 0.93, "grainMixer": 0, "grainOverlay": 0 } },
    { "name": "1960s", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colors": ["#000000", "#082400", "#b1aa91", "#8e8c15"], "positions": 42, "waveX": 0.45, "waveXShift": 0, "waveY": 1, "waveYShift": 0, "mixing": 0, "grainMixer": 0.37, "grainOverlay": 0.78 } },
    { "name": "Sunset", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colors": ["#264653", "#9c2b2b", "#f4a261", "#ffffff"], "positions": 0, "waveX": 0.6, "waveXShift": 0.7, "waveY": 0.7, "waveYShift": 0.7, "mixing": 0.5, "grainMixer": 0, "grainOverlay": 0 } },
    { "name": "Sea", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colors": ["#013b65", "#03738c", "#a3d3ff", "#f2faef"], "positions": 0, "waveX": 0.53, "waveXShift": 0, "waveY": 0.95, "waveYShift": 0.64, "mixing": 0.5, "grainMixer": 0, "grainOverlay": 0 } }
  ],
  StaticRadialGradient: [
    { "name": "Default", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#000000", "colors": ["#00bbff", "#00ffe1", "#ffffff"], "radius": 0.8, "focalDistance": 0.99, "focalAngle": 0, "falloff": 0.24, "mixing": 0.5, "distortion": 0, "distortionShift": 0, "distortionFreq": 12, "grainMixer": 0, "grainOverlay": 0 } },
    { "name": "Lo-Fi", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#2e1f27", "colors": ["#d72638", "#3f88c5", "#f49d37"], "radius": 1, "focalDistance": 0, "focalAngle": 0, "falloff": 0.9, "mixing": 0.7, "distortion": 0, "distortionShift": 0, "distortionFreq": 12, "grainMixer": 1, "grainOverlay": 0.5 } },
    { "name": "Cross Section", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#3d348b", "colors": ["#7678ed", "#f7b801", "#f18701", "#37a066"], "radius": 1, "focalDistance": 0, "focalAngle": 0, "falloff": 0, "mixing": 0, "distortion": 1, "distortionShift": 0, "distortionFreq": 12, "grainMixer": 0, "grainOverlay": 0 } },
    { "name": "Radial", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0, "frame": 0, "colorBack": "#264653", "colors": ["#9c2b2b", "#f4a261", "#ffffff"], "radius": 1, "focalDistance": 0, "focalAngle": 0, "falloff": 0, "mixing": 1, "distortion": 0, "distortionShift": 0, "distortionFreq": 12, "grainMixer": 0, "grainOverlay": 0 } }
  ],
  Swirl: [
    { "name": "Default", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.32, "frame": 0, "colorBack": "#330000", "colors": ["#ffd1d1", "#ff8a8a", "#660000"], "bandCount": 4, "twist": 0.1, "center": 0.2, "proportion": 0.5, "softness": 0, "noiseFrequency": 0.4, "noise": 0.2 } },
    { "name": "007", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#E9E7DA", "colors": ["#000000"], "bandCount": 5, "twist": 0.3, "center": 0, "proportion": 0, "softness": 0, "noiseFrequency": 0.5, "noise": 0 } },
    { "name": "Opening", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": -0.4, "offsetY": 1, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "colorBack": "#ff8b61", "colors": ["#fefff0", "#ffd8bd", "#ff8b61"], "bandCount": 2, "twist": 0.3, "center": 0.2, "proportion": 0.5, "softness": 0, "noiseFrequency": 0, "noise": 0 } },
    { "name": "Candy", "params": { "fit": "contain", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#ffcd66", "colors": ["#6bbceb", "#d7b3ff", "#ff9fff"], "bandCount": 2, "twist": 0.15, "center": 0.2, "proportion": 0.5, "softness": 1, "noiseFrequency": 0.5, "noise": 0 } }
  ],
  Voronoi: [
    { "name": "Default", "params": { "fit": "none", "scale": 0.5, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "colors": ["#ff8247", "#ffe53d"], "stepsPerColor": 3, "colorGlow": "#ffffff", "colorGap": "#2e0000", "distortion": 0.4, "gap": 0.04, "glow": 0 } },
    { "name": "Lights", "params": { "fit": "none", "scale": 3.3, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "colors": ["#fffffffc", "#bbff00", "#00ffff"], "colorGlow": "#ff00d0", "colorGap": "#ff00d0", "stepsPerColor": 2, "distortion": 0.38, "gap": 0, "glow": 1 } },
    { "name": "Cells", "params": { "fit": "none", "scale": 0.5, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "colors": ["#ffffff"], "stepsPerColor": 1, "colorGlow": "#ffffff", "colorGap": "#000000", "distortion": 0.5, "gap": 0.03, "glow": 0.8 } },
    { "name": "Bubbles", "params": { "fit": "none", "scale": 0.75, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.5, "frame": 0, "colors": ["#83c9fb"], "stepsPerColor": 1, "colorGlow": "#ffffff", "colorGap": "#ffffff", "distortion": 0.4, "gap": 0, "glow": 1 } }
  ],
  Warp: [
    { "name": "Default", "params": { "fit": "none", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colors": ["#121212", "#9470ff", "#121212", "#8838ff"], "proportion": 0.45, "softness": 1, "distortion": 0.25, "swirl": 0.8, "swirlIterations": 10, "shapeScale": 0.1, "shape": "checks" } },
    { "name": "Cauldron Pot", "params": { "fit": "none", "scale": 0.9, "rotation": 160, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 10, "frame": 0, "colors": ["#a7e58b", "#324472", "#0a180d"], "proportion": 0.64, "softness": 1.5, "distortion": 0.2, "swirl": 0.86, "swirlIterations": 7, "shapeScale": 0.6, "shape": "edge" } },
    { "name": "Live Ink", "params": { "fit": "none", "scale": 1.2, "rotation": 44, "offsetX": 0, "offsetY": -0.3, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 2.5, "frame": 0, "colors": ["#111314", "#9faeab", "#f3fee7", "#f3fee7"], "proportion": 0.05, "softness": 0, "distortion": 0.25, "swirl": 0.8, "swirlIterations": 10, "shapeScale": 0.28, "shape": "checks" } },
    { "name": "Kelp", "params": { "fit": "none", "scale": 0.8, "rotation": 50, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 20, "frame": 0, "colors": ["#dbff8f", "#404f3e", "#091316"], "proportion": 0.67, "softness": 0, "distortion": 0, "swirl": 0.2, "swirlIterations": 3, "shapeScale": 1, "shape": "stripes" } },
    { "name": "Nectar", "params": { "fit": "none", "scale": 2, "rotation": 0, "offsetX": 0, "offsetY": 0.6, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 4.2, "frame": 0, "colors": ["#151310", "#d3a86b", "#f0edea"], "proportion": 0.24, "softness": 1, "distortion": 0.21, "swirl": 0.57, "swirlIterations": 10, "shapeScale": 0.75, "shape": "edge" } },
    { "name": "Passion", "params": { "fit": "none", "scale": 2.5, "rotation": 1.35, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 3, "frame": 0, "colors": ["#3b1515", "#954751", "#ffc085"], "proportion": 0.5, "softness": 1, "distortion": 0.09, "swirl": 0.9, "swirlIterations": 6, "shapeScale": 0.25, "shape": "checks" } }
  ],
  Water: [
    { "name": "Default", "params": { "fit": "contain", "scale": 0.8, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#909090", "colorHighlight": "#ffffff", "highlights": 0.07, "layering": 0.5, "edges": 0.8, "waves": 0.3, "caustic": 0.1, "size": 1 } },
    { "name": "Slow-mo", "params": { "fit": "cover", "scale": 1, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 0.1, "frame": 0, "colorBack": "#909090", "colorHighlight": "#ffffff", "highlights": 0.4, "layering": 0, "edges": 0, "waves": 0, "caustic": 0.2, "size": 0.7 } },
    { "name": "Abstract", "params": { "fit": "cover", "scale": 3, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 1, "frame": 0, "colorBack": "#909090", "colorHighlight": "#ffffff", "highlights": 0, "layering": 0, "edges": 1, "waves": 1, "caustic": 0.4, "size": 0.15 } },
    { "name": "Streaming", "params": { "fit": "contain", "scale": 0.4, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "speed": 2, "frame": 0, "colorBack": "#909090", "colorHighlight": "#ffffff", "highlights": 0, "layering": 0, "edges": 0, "waves": 0.5, "caustic": 0, "size": 0.5 } }
  ],
  Waves: [
    { "name": "Default", "params": { "fit": "none", "scale": 0.6, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorFront": "#ffbb00", "colorBack": "#000000", "shape": 0, "frequency": 0.5, "amplitude": 0.5, "spacing": 1.2, "proportion": 0.1, "softness": 0 } },
    { "name": "Groovy", "params": { "fit": "none", "scale": 5, "rotation": 90, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorFront": "#fcfcee", "colorBack": "#ff896b", "shape": 3, "frequency": 0.2, "amplitude": 0.25, "spacing": 1.17, "proportion": 0.57, "softness": 0 } },
    { "name": "Tangled up", "params": { "fit": "none", "scale": 0.5, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorFront": "#133a41", "colorBack": "#c2d8b6", "shape": 2.07, "frequency": 0.44, "amplitude": 0.57, "spacing": 1.05, "proportion": 0.75, "softness": 0 } },
    { "name": "Ride the wave", "params": { "fit": "none", "scale": 1.7, "rotation": 0, "offsetX": 0, "offsetY": 0, "originX": 0.5, "originY": 0.5, "worldWidth": 0, "worldHeight": 0, "colorFront": "#fdffe6", "colorBack": "#1f1f1f", "shape": 2.25, "frequency": 0.2, "amplitude": 1, "spacing": 1.25, "proportion": 1, "softness": 0 } }
  ]
};

// vendor/openpaper-core/src/shaders/registry.ts
var SHADER_COMPONENTS = [
  "ShaderPaperTexture",
  "ShaderFlutedGlass",
  "ShaderWater",
  "ShaderImageDithering",
  "ShaderHalftoneDots",
  "ShaderHalftoneCmyk",
  "ShaderLensDistortion",
  "ShaderHeatmap",
  "ShaderLiquidMetal",
  "ShaderGemSmoke",
  "ShaderMeshGradient",
  "ShaderStaticMeshGradient",
  "ShaderStaticRadialGradient",
  "ShaderDithering",
  "ShaderGrainGradient",
  "ShaderDotOrbit",
  "ShaderDotGrid",
  "ShaderWarp",
  "ShaderSpiral",
  "ShaderSwirl",
  "ShaderWaves",
  "ShaderNeuroNoise",
  "ShaderPerlinNoise",
  "ShaderSimplexNoise",
  "ShaderVoronoi",
  "ShaderPulsingBorder",
  "ShaderMetaBalls",
  "ShaderColorPanels",
  "ShaderSmokeRing",
  "ShaderGodRays"
];
var pct = (name, label, min, max, o = {}) => ({
  kind: "number",
  name,
  label,
  format: "percent",
  min,
  max,
  step: o.step ?? 0.01,
  ...o.snaps ? { snaps: o.snaps } : {},
  ...o.group ? { group: o.group } : {}
});
var deg = (name, label, min, max, o = {}) => ({
  kind: "number",
  name,
  label,
  format: "degrees",
  min,
  max,
  step: o.step ?? 1,
  ...o.snaps ? { snaps: o.snaps } : {},
  ...o.group ? { group: o.group } : {}
});
var num = (name, label, min, max, step, o = {}) => ({
  kind: "number",
  name,
  label,
  format: "number",
  min,
  max,
  step,
  ...o.group ? { group: o.group } : {}
});
var seg = (name, label, options, group) => ({
  kind: "enum",
  name,
  label,
  options,
  control: "segmented",
  ...group ? { group } : {}
});
var menu = (name, label, options) => ({ kind: "enum", name, label, options, control: "select" });
var bool = (name, label) => ({ kind: "boolean", name, label });
var color = (name, label, group) => ({ kind: "color", name, label, ...group ? { group } : {} });
var colors = (max, label = "Colors") => ({ kind: "colors", name: "colors", label, max });
var image = (label = "Image") => ({ kind: "image", name: "image", label });
var speed = (max, step = 0.01) => pct("speed", "Speed", 0, max, { snaps: [1], step });
var scale = (min, max) => pct("scale", "Scale", min, max, { snaps: [1] });
var rotation = () => deg("rotation", "Rotation", -360, 360, { snaps: [0] });
var angle = (min = -360, max = 360) => deg("angle", "Angle", min, max, min < 0 ? { snaps: [0] } : {});
var offsets = () => [pct("offsetX", "Offset X", -1, 1, { snaps: [0] }), pct("offsetY", "Offset Y", -1, 1, { snaps: [0] })];
var fit = (label = "Fit") => seg("fit", label, ["contain", "cover"]);
var grain = (withSize = false) => [
  pct("grainMixer", "Mixing", 0, 1, { group: "grain" }),
  pct("grainOverlay", "Overlay", 0, 1, { group: "grain" }),
  ...withSize ? [pct("grainSize", "Size", 0, 1, { group: "grain" })] : []
];
var GRAIN = { id: "grain", label: "Grain", optional: true, enable: { grainMixer: 0.1, grainOverlay: 0.1 } };
var MARGIN_SNAPS = [0.1, 0.3, 0.5, 0.7, 0.9];
var margins = (group) => ["Left", "Right", "Top", "Bottom"].map((side) => pct(`margin${side}`, side, 0, 1, { snaps: MARGIN_SNAPS, group }));
var SHAPES = ["none", "circle", "daisy", "diamond", "metaballs"];
var DITHER_TYPES = ["random", "2x2", "4x4", "8x8"];
function def(component, name, label, category, animated, description, params, groups = []) {
  const slug = name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  return { component, name, label, slug, category, animated, description, params, groups };
}
var SHADERS = [
  // ---- image filters ----
  def("ShaderPaperTexture", "PaperTexture", "Paper Texture", "image", false, "A paper or card surface with grain, fibres, folds, wrinkles and crumples; an image is printed onto the sheet and bends with it.", [
    image(),
    fit(),
    bool("clip", "Clip to image"),
    pct("scale", "Scale", 0.3, 3, { snaps: [1] }),
    num("seed", "Seed", 0, 1e3, 1),
    deg("angle", "Angle", 0, 360),
    pct("distortion", "Distortion", -1, 1, { snaps: [0] }),
    pct("roughness", "Roughness", 0, 1),
    pct("roughnessSize", "Roughness size", 0, 1),
    pct("roughnessRows", "Roughness rows", 0, 1),
    pct("fiber", "Fiber", 0, 1),
    pct("fiberSize", "Fiber size", 0, 1),
    pct("drops", "Drops", 0, 1),
    pct("blending", "Blending", 0, 1),
    pct("folds", "Strength", 0, 1, { group: "folds" }),
    pct("foldSizeX", "Size X", 0, 1, { snaps: [0.5], group: "folds" }),
    pct("foldSizeY", "Size Y", 0, 1, { snaps: [0.5], group: "folds" }),
    pct("foldOffsetX", "Offset X", 0, 1, { snaps: [0.5], group: "folds" }),
    pct("foldOffsetY", "Offset Y", 0, 1, { snaps: [0.5], group: "folds" }),
    pct("wrinkles", "Strength", 0, 1, { group: "wrinkles" }),
    pct("wrinkleSize", "Size", 0, 1, { group: "wrinkles" }),
    pct("crumples", "Strength", 0, 1, { group: "crumples" }),
    num("crumpleCount", "Count", 2, 15, 1, { group: "crumples" }),
    color("colorPaper", "Paper", "colors"),
    color("colorShadow", "Shadow", "colors")
  ], [
    { id: "folds", label: "Folds", optional: true, enable: { folds: 0.4 } },
    { id: "wrinkles", label: "Wrinkles", optional: true, enable: { wrinkles: 0.4 } },
    { id: "crumples", label: "Crumples", optional: true, enable: { crumples: 0.4, crumpleCount: 6 } },
    { id: "colors", label: "Colors", optional: false }
  ]),
  def("ShaderFlutedGlass", "FlutedGlass", "Fluted Glass", "image", false, "Ribbed glass: the image is sliced into stripes that each refract it, with optional highlights and shadows on the ribs.", [
    image(),
    menu("shape", "Shape", ["lines", "linesIrregular", "wave", "zigzag", "pattern"]),
    menu("distortionShape", "Distortion shape", ["prism", "lens", "contour", "cascade", "flat"]),
    fit(),
    pct("size", "Size", 0.01, 1),
    pct("highlights", "Highlights", 0, 1),
    pct("shadows", "Shadows", 0, 1),
    angle(),
    pct("distortion", "Distortion", 0, 1),
    pct("shift", "Shift", -1, 1, { snaps: [0] }),
    pct("stretch", "Stretch", 0, 1),
    pct("blur", "Blur", 0, 1),
    pct("edges", "Edges", 0, 1),
    scale(0.1, 3),
    ...grain(),
    ...margins("margin"),
    color("colorHighlight", "Highlight", "colors"),
    color("colorShadow", "Shadow", "colors")
  ], [GRAIN, { id: "margin", label: "Margin", optional: true, enable: { marginLeft: 0.1, marginRight: 0.1, marginTop: 0.1, marginBottom: 0.1 } }, { id: "colors", label: "Colors", optional: false }]),
  def("ShaderWater", "Water", "Water", "image", true, "Water caustics: the image wobbles under moving ripples of refracted light.", [
    image(),
    fit("Image fit"),
    speed(2),
    pct("size", "Size", 0.01, 7, { snaps: [1] }),
    scale(0.1, 3),
    pct("highlights", "Highlights", 0, 1),
    pct("layering", "Layering", 0, 1),
    pct("edges", "Edges", 0, 1),
    pct("waves", "Waves", 0, 1),
    pct("caustic", "Caustic", 0, 1),
    color("colorHighlight", "Highlight")
  ]),
  def("ShaderImageDithering", "ImageDithering", "Image Dithering", "image", false, "Turns an image into a retro pixel dither (random or Bayer patterns) with a small palette or its own quantised colours.", [
    image(),
    seg("type", "Type", DITHER_TYPES),
    fit(),
    bool("originalColors", "Original colors"),
    bool("inverted", "Inverted"),
    scale(0.1, 3),
    num("size", "Dither size", 0.1, 120, 0.1),
    num("colorSteps", "Color steps", 1, 7, 1),
    color("colorFront", "Front", "colors"),
    color("colorHighlight", "Highlight", "colors")
  ], [{ id: "colors", label: "Foreground", optional: false }]),
  def("ShaderHalftoneDots", "HalftoneDots", "Halftone Dots", "image", false, "A halftone screen of the image on a square or hex grid, from classic dots to gooey, merging blobs.", [
    image(),
    seg("type", "Type", ["classic", "gooey", "holes", "soft"]),
    fit(),
    bool("originalColors", "Original colors"),
    bool("inverted", "Inverted"),
    seg("grid", "Grid", ["hex", "square"]),
    pct("size", "Size", 0.01, 1),
    pct("radius", "Radius", 0, 2, { snaps: [1] }),
    pct("contrast", "Contrast", 0, 1),
    scale(0.1, 4),
    ...grain(true),
    color("colorFront", "Foreground")
  ], [GRAIN]),
  def("ShaderHalftoneCmyk", "HalftoneCmyk", "Halftone CMYK", "image", false, "Four-colour print: the image separated into cyan, magenta, yellow and black dot screens on paper.", [
    image(),
    seg("type", "Type", ["dots", "ink", "sharp"]),
    fit(),
    pct("size", "Size", 0.01, 1),
    pct("gridNoise", "Grid noise", 0.01, 1),
    pct("softness", "Softness", 0, 1),
    pct("contrast", "Contrast", 0, 2, { snaps: [1] }),
    scale(0.1, 4),
    color("colorC", "Cyan", "inks"),
    color("colorM", "Magenta", "inks"),
    color("colorY", "Yellow", "inks"),
    color("colorK", "Black", "inks"),
    pct("gainC", "Cyan", -1, 1, { snaps: [0], group: "gain" }),
    pct("gainM", "Magenta", -1, 1, { snaps: [0], group: "gain" }),
    pct("gainY", "Yellow", -1, 1, { snaps: [0], group: "gain" }),
    pct("gainK", "Black", -1, 1, { snaps: [0], group: "gain" }),
    pct("floodC", "Cyan", 0, 1, { group: "flood" }),
    pct("floodM", "Magenta", 0, 1, { group: "flood" }),
    pct("floodY", "Yellow", 0, 1, { group: "flood" }),
    pct("floodK", "Black", 0, 1, { group: "flood" }),
    ...grain(true)
  ], [
    { id: "inks", label: "Inks", optional: false },
    { id: "gain", label: "Gain", optional: false },
    { id: "flood", label: "Flood", optional: false },
    GRAIN
  ]),
  def("ShaderLensDistortion", "LensDistortion", "Lens Distortion", "image", false, "Chromatic aberration and lens bulge: the image splits into shifted colour layers, optionally swirled or noisy.", [
    image(),
    fit(),
    pct("spread", "Spread", 0, 1),
    pct("bias", "Bias", -1, 1, { snaps: [0] }),
    deg("angle", "Angle", 0, 360),
    pct("perspective", "Perspective", 0, 1),
    num("count", "Count", 2, 50, 1),
    pct("dispersion", "Dispersion", 0, 1),
    pct("dispersionShift", "Dispersion shift", -1, 1, { snaps: [0] }),
    pct("dispersionColor", "Dispersion color", 0, 1),
    pct("focusCenter", "Focus center", 0, 1),
    pct("focusEdges", "Focus edges", 0, 1),
    pct("swirl", "Swirl", -1, 1, { snaps: [0] }),
    pct("noise", "Noise", 0, 1),
    pct("noiseFrequency", "Noise frequency", 0, 1),
    pct("noiseOffset", "Noise offset", 0, 1),
    pct("lensBulge", "Lens bulge", -1, 1, { snaps: [0] }),
    pct("lensCircle", "Lens circle", 0, 1),
    scale(0.1, 3),
    pct("imageX", "Position X", -1, 1, { snaps: [0] }),
    pct("imageY", "Position Y", -1, 1, { snaps: [0] }),
    ...grain()
  ], [GRAIN]),
  // ---- logo animations ----
  def("ShaderHeatmap", "Heatmap", "Heatmap", "logo", true, "A thermal-camera glow sweeping through and around a logo silhouette.", [
    image("Shape"),
    angle(),
    pct("noise", "Noise", 0, 1),
    pct("innerGlow", "Inner glow", 0, 1),
    pct("outerGlow", "Outer glow", 0, 1),
    pct("contour", "Contour", 0, 1, { step: 1e-3 }),
    speed(5),
    scale(0.1, 2),
    colors(10, "Foreground")
  ]),
  def("ShaderLiquidMetal", "LiquidMetal", "Liquid Metal", "logo", true, "Liquid chrome: reflective stripes flowing along the edges of a logo or a built-in shape.", [
    image("Shape"),
    menu("shape", "Shape", SHAPES),
    pct("repetition", "Repetition", 1, 10),
    pct("contour", "Contour", 0, 1),
    pct("distortion", "Distortion", 0, 1),
    pct("softness", "Softness", 0, 1),
    angle(),
    pct("shiftRed", "Redshift", -1, 1, { snaps: [0] }),
    pct("shiftBlue", "Blueshift", -1, 1, { snaps: [0] }),
    speed(3),
    scale(0, 4),
    color("colorTint", "Tint")
  ]),
  def("ShaderGemSmoke", "GemSmoke", "Gem Smoke", "logo", true, "Coloured smoke swirling inside and around a glassy logo or shape.", [
    image("Shape"),
    menu("shape", "Shape", SHAPES),
    pct("size", "Size", 0, 1),
    pct("outerDistortion", "Outer distortion", 0, 1),
    pct("innerDistortion", "Inner distortion", 0, 1),
    pct("outerGlow", "Outer glow", 0, 1),
    pct("innerGlow", "Inner glow", 0, 1),
    pct("offset", "Offset", -1, 1, { snaps: [0] }),
    angle(),
    speed(3),
    scale(0, 4),
    colors(5),
    color("colorInner", "Inner")
  ]),
  // ---- effects ----
  def("ShaderMeshGradient", "MeshGradient", "Mesh Gradient", "effect", true, "Soft colour blobs drifting and blending into each other, with organic distortion and swirl.", [
    speed(2),
    scale(0.1, 5),
    pct("distortion", "Distortion", 0, 1),
    pct("swirl", "Swirl", 0, 1),
    ...grain(),
    colors(10, "Foreground")
  ], [GRAIN]),
  def("ShaderStaticMeshGradient", "StaticMeshGradient", "Static Mesh Gradient", "effect", false, "A still mesh gradient from seeded colour points, warped by horizontal and vertical waves.", [
    num("positions", "Positions", 0, 100, 0.1),
    pct("waveX", "Horizontal wave", 0, 1),
    pct("waveXShift", "Horizontal wave shift", 0, 1),
    pct("waveY", "Vertical wave", 0, 1),
    pct("waveYShift", "Vertical wave shift", 0, 1),
    pct("mixing", "Mixing", 0, 1),
    pct("scale", "Scale", 0.01, 10, { snaps: [1] }),
    rotation(),
    ...grain(),
    colors(10, "Foreground")
  ], [GRAIN]),
  def("ShaderStaticRadialGradient", "StaticRadialGradient", "Static Radial Gradient", "effect", false, "A radial gradient with a movable focal point, falloff, optional ripples and grain.", [
    pct("radius", "Radius", 0, 3, { snaps: [1] }),
    pct("focalDistance", "Focal distance", 0, 3, { snaps: [1] }),
    deg("focalAngle", "Focal angle", -360, 360, { snaps: [0] }),
    pct("falloff", "Falloff", -1, 1, { snaps: [0] }),
    pct("mixing", "Mixing", 0, 1),
    pct("scale", "Scale", 0.01, 10, { snaps: [1] }),
    ...offsets(),
    pct("distortion", "Strength", 0, 1, { group: "distortion" }),
    pct("distortionShift", "Shift", -1, 1, { snaps: [0], group: "distortion" }),
    num("distortionFreq", "Frequency", 0, 40, 1, { group: "distortion" }),
    ...grain(),
    colors(10, "Foreground")
  ], [{ id: "distortion", label: "Distortion", optional: true, enable: { distortion: 0.5 } }, GRAIN]),
  def("ShaderDithering", "Dithering", "Dithering", "effect", true, "Two-colour pixel dithering of an animated shape (sphere, waves, ripples, swirl\u2026).", [
    seg("type", "Type", DITHER_TYPES),
    menu("shape", "Shape", ["simplex", "warp", "dots", "wave", "ripple", "swirl", "sphere"]),
    speed(2),
    scale(0, 4),
    num("size", "Dither size", 0.1, 120, 0.1),
    color("colorFront", "Foreground")
  ]),
  def("ShaderGrainGradient", "GrainGradient", "Grain Gradient", "effect", true, "A grainy, noise-textured multi-colour gradient in several animated shapes.", [
    menu("shape", "Shape", ["blob", "corners", "dots", "ripple", "sphere", "truchet", "wave"]),
    speed(2),
    pct("softness", "Softness", 0, 1),
    pct("intensity", "Intensity", 0, 1),
    pct("noise", "Noise", 0, 1),
    scale(0, 4),
    rotation(),
    ...offsets(),
    colors(7, "Foreground")
  ]),
  def("ShaderDotOrbit", "DotOrbit", "Dot Orbit", "effect", true, "A grid of dots, each circling its cell while cycling through the palette.", [
    speed(2),
    scale(0.1, 2),
    pct("size", "Size", 0, 1),
    pct("sizeRange", "Size range", 0, 1),
    pct("spreading", "Spreading", 0, 1),
    num("stepsPerColor", "Steps per color", 1, 4, 1),
    colors(10, "Foreground")
  ]),
  def("ShaderDotGrid", "DotGrid", "Dot Grid", "effect", false, "A regular grid of circles, diamonds, squares or triangles with optional stroke and random variation.", [
    seg("shape", "Shape", ["circle", "diamond", "square", "triangle"]),
    num("size", "Size", 0, 100, 0.1),
    num("gapX", "Gap X", 0, 1e3, 1),
    num("gapY", "Gap Y", 0, 1e3, 1),
    num("strokeWidth", "Stroke width", 0, 100, 0.1),
    pct("sizeRange", "Size range", 0, 1),
    pct("opacityRange", "Opacity range", 0, 1),
    color("colorFill", "Foreground"),
    color("colorStroke", "Stroke")
  ]),
  def("ShaderWarp", "Warp", "Warp", "effect", true, "Colour fields over checks or stripes, warped by noise and swirls into marbled, fluid forms.", [
    seg("shape", "Shape", ["checks", "stripes", "edge"]),
    speed(10, 0.1),
    scale(0, 5),
    pct("softness", "Softness", 0, 1),
    pct("proportion", "Proportion", 0, 1),
    pct("swirl", "Swirl", 0, 2, { snaps: [1] }),
    num("swirlIterations", "Swirl iterations", 1, 20, 1),
    pct("distortion", "Distortion", 0, 2, { snaps: [1] }),
    pct("shapeScale", "Shape scale", 0, 2, { snaps: [1] }),
    colors(10, "Foreground")
  ]),
  def("ShaderSpiral", "Spiral", "Spiral", "effect", true, "A single-colour spiral, from crisp lines to whirlpools and wavy rings.", [
    speed(5),
    scale(0, 4),
    rotation(),
    pct("softness", "Softness", 0, 1),
    pct("density", "Density", 0, 1),
    pct("distortion", "Distortion", 0, 1),
    pct("strokeWidth", "Stroke width", 0, 1),
    pct("strokeTaper", "Stroke taper", 0, 1),
    pct("strokeCap", "Stroke cap", 0, 1),
    pct("noiseFrequency", "Noise frequency", 0, 2, { snaps: [1] }),
    pct("noise", "Noise power", 0, 1),
    ...offsets(),
    color("colorFront", "Foreground")
  ]),
  def("ShaderSwirl", "Swirl", "Swirl", "effect", true, "Bands of colour twisting around a centre into spirals and arcs.", [
    speed(5),
    scale(0, 4),
    pct("softness", "Softness", 0, 1),
    num("bandCount", "Band count", 0, 15, 1),
    pct("twist", "Twist", 0, 1),
    pct("proportion", "Proportion", 0, 1),
    pct("center", "Center", 0, 1),
    pct("noiseFrequency", "Noise frequency", 0, 2, { snaps: [1] }),
    pct("noise", "Noise power", 0, 1),
    ...offsets(),
    colors(10, "Foreground")
  ]),
  def("ShaderWaves", "Waves", "Waves", "effect", false, "Repeating lines, from sharp zigzags through sine waves to irregular waves.", [
    pct("scale", "Scale", 0.01, 10, { snaps: [1] }),
    rotation(),
    pct("frequency", "Frequency", 0, 2, { snaps: [1] }),
    pct("amplitude", "Amplitude", 0, 10, { snaps: [1] }),
    pct("spacing", "Spacing", 0, 10, { snaps: [1] }),
    pct("proportion", "Proportion", 0, 1),
    pct("softness", "Softness", 0, 1),
    pct("shape", "Shape", 0, 3, { snaps: [1] }),
    color("colorFront", "Foreground")
  ]),
  def("ShaderNeuroNoise", "NeuroNoise", "Neuro Noise", "effect", true, "A glowing web of fluid lines with bright crossings.", [
    speed(10),
    scale(0, 2),
    pct("brightness", "Brightness", 0, 1),
    pct("contrast", "Contrast", 0, 1),
    color("colorFront", "Foreground"),
    color("colorMid", "Tint")
  ]),
  def("ShaderPerlinNoise", "PerlinNoise", "Perlin Noise", "effect", true, "Animated 3D Perlin noise with octave controls, thresholded into two colours.", [
    speed(3),
    scale(0, 10),
    pct("proportion", "Proportion", 0, 1),
    pct("softness", "Softness", 0, 1),
    num("octaveCount", "Octaves", 1, 8, 1),
    num("lacunarity", "Lacunarity", 1.5, 10, 0.1),
    pct("persistence", "Persistence", 0, 1),
    color("colorFront", "Foreground")
  ]),
  def("ShaderSimplexNoise", "SimplexNoise", "Simplex Noise", "effect", true, "A multi-colour gradient mapped onto smooth, slowly morphing noise curves.", [
    speed(10, 0.1),
    pct("scale", "Scale", 0, 10, { snaps: [1], step: 0.1 }),
    num("stepsPerColor", "Steps per color", 1, 10, 1),
    pct("softness", "Softness", 0, 1),
    colors(10, "Foreground")
  ]),
  def("ShaderVoronoi", "Voronoi", "Voronoi", "effect", true, "Animated Voronoi cells with gap lines and an inner glow.", [
    speed(2, 0.1),
    scale(0.1, 5),
    num("stepsPerColor", "Steps per color", 1, 5, 1),
    pct("glow", "Inner glow", 0, 1),
    pct("gap", "Gap", 0, 0.1, { step: 1e-3 }),
    pct("distortion", "Distortion", 0, 0.5),
    colors(5, "Foreground"),
    color("colorGlow", "Glow"),
    color("colorGap", "Gap")
  ]),
  def("ShaderPulsingBorder", "PulsingBorder", "Pulsing Border", "effect", true, "Luminous colour trails racing around a glowing rounded border, with pulse and smoke.", [
    seg("aspectRatio", "Aspect ratio", ["auto", "square"]),
    speed(2),
    pct("scale", "Scale", 0, 1.5, { snaps: [1] }),
    pct("roundness", "Roundness", 0, 1),
    pct("softness", "Softness", 0, 1),
    rotation(),
    pct("thickness", "Thickness", 0, 1),
    pct("intensity", "Intensity", 0, 1),
    pct("bloom", "Bloom", 0, 1),
    num("spots", "Spot count", 1, 4, 1),
    pct("spotSize", "Spot size", 0, 1),
    pct("pulse", "Pulse", 0, 1),
    pct("smoke", "Smoke", 0, 1),
    pct("smokeSize", "Smoke size", 0, 1),
    ...margins("margins"),
    colors(5, "Foreground")
  ], [{ id: "margins", label: "Margins", optional: true, enable: { marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0 } }]),
  def("ShaderMetaBalls", "Metaballs", "Metaballs", "effect", true, "Gooey coloured balls orbiting the centre and merging into each other.", [
    speed(2),
    scale(0, 4),
    pct("size", "Size", 0.01, 1.25, { snaps: [1] }),
    num("count", "Count", 1, 20, 1),
    colors(8, "Foreground")
  ]),
  def("ShaderColorPanels", "ColorPanels", "Color Panels", "effect", true, "Translucent panels rotating around a central axis in pseudo-3D.", [
    speed(4),
    scale(0, 4),
    pct("density", "Density", 0, 7, { snaps: [1] }),
    pct("angle1", "Skew left", -1, 1, { snaps: [0] }),
    pct("angle2", "Skew right", -1, 1, { snaps: [0] }),
    pct("length", "Length", 0, 3, { snaps: [1] }),
    bool("edges", "Edges"),
    pct("blur", "Blur", 0, 0.5),
    pct("fadeIn", "Fade in", 0, 1),
    pct("fadeOut", "Fade out", 0, 1),
    pct("gradient", "Gradient", 0, 1),
    rotation(),
    ...offsets(),
    colors(7, "Foreground")
  ]),
  def("ShaderSmokeRing", "SmokeRing", "Smoke Ring", "effect", true, "A smoky, multi-colour halo shaped by layered noise.", [
    speed(3),
    scale(0, 2),
    pct("thickness", "Thickness", 0, 1),
    pct("radius", "Radius", 0, 1),
    pct("innerShape", "Inner shape", 0, 2, { snaps: [1] }),
    pct("noiseScale", "Noise scale", 0, 5, { snaps: [1] }),
    num("noiseIterations", "Noise iterations", 1, 8, 1),
    ...offsets(),
    colors(10, "Foreground")
  ]),
  def("ShaderGodRays", "GodRays", "God Rays", "effect", true, "Light rays streaming out from a glowing centre, with bloom.", [
    speed(4),
    scale(0, 4),
    pct("intensity", "Intensity", 0, 1),
    pct("density", "Density", 0, 1),
    pct("spotty", "Spotty", 0, 1),
    pct("midSize", "Mid size", 0, 10),
    pct("midIntensity", "Mid intensity", 0, 1),
    pct("bloom", "Bloom", 0, 1),
    ...offsets(),
    colors(5, "Foreground"),
    color("colorBloom", "Bloom")
  ])
];
var BY_COMPONENT = new Map(SHADERS.map((s) => [s.component, s]));
var BY_ALIAS = /* @__PURE__ */ new Map();
for (const s of SHADERS) {
  for (const alias of [s.component, s.name, s.slug, s.label, s.component.slice("Shader".length)]) {
    BY_ALIAS.set(alias.toLowerCase().replace(/[\s_-]/g, ""), s);
  }
}
function isShaderComponent(component) {
  return !!component && BY_COMPONENT.has(component);
}
function shaderDef(component) {
  return BY_COMPONENT.get(component);
}
function findShader(name) {
  return BY_ALIAS.get(name.toLowerCase().replace(/[\s_-]/g, ""));
}
function shaderPresets(s) {
  return SHADER_PRESETS[s.name] ?? [];
}
function shaderHasColorBack(s) {
  return shaderPresets(s).some((p4) => "colorBack" in p4.params);
}

// vendor/openpaper-core/src/model/types.ts
var COMPONENT_TYPES = ["PageRoot", "Frame", "Text", "Rectangle", "SVG", "Image", "Video", "Lottie", "Embed", ...SHADER_COMPONENTS];

// vendor/openpaper-core/src/routes.ts
var SHADER_RUNTIME_PATH = "/__op/shaders.js";
var LOTTIE_RUNTIME_PATH = "/__op/lottie.js";
var EMBED_ROUTE = "/__op/embed/";
function embedPath(fileId, nodeId, version) {
  return `${EMBED_ROUTE}${encodeURIComponent(fileId)}/${encodeURIComponent(nodeId)}?v=${version}`;
}
var PAPER_GEN_SCHEME = "paper-gen://";
function isGenerationUrl(url) {
  return url.startsWith(PAPER_GEN_SCHEME);
}

// vendor/openpaper-core/src/model/ids.ts
function formatNodeId(counter) {
  return `${counter.toString(36).toUpperCase()}-0`;
}
function formatPageId(counter) {
  return `p-${counter.toString(36)}-0`;
}
var NODE_ID = /^([0-9A-Z]+)-[0-9A-Z]+$/;
var PAGE_ID = /^p-([0-9a-z]+)-[0-9a-z]+$/;
var TOKEN_ID = /^t:([0-9a-z]+)-/;
function counterOf(re, id) {
  const m = re.exec(id);
  return m ? parseInt(m[1], 36) || 0 : 0;
}
function countersFor(nodes, pages) {
  let n = 0;
  let p4 = 0;
  for (const id of Object.keys(nodes)) n = Math.max(n, counterOf(NODE_ID, id));
  for (const id of Object.keys(pages)) p4 = Math.max(p4, counterOf(PAGE_ID, id));
  return { nodes: n, pages: p4 };
}
function nextTokenId(tokens) {
  const max = tokens.reduce((m, t) => Math.max(m, counterOf(TOKEN_ID, t.id)), 0);
  return `t:${(max + 1).toString(36)}-0`;
}
var ROOT_PREFIX = "root_node_";
function pageRootIdFor(pageId) {
  return `${ROOT_PREFIX}${pageId}`;
}
function pageIdFromRootId(rootId) {
  return rootId.startsWith(ROOT_PREFIX) ? rootId.slice(ROOT_PREFIX.length) : null;
}
var CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function ulid() {
  let time = "";
  let t = Date.now();
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes2 = new Uint8Array(16);
  const c2 = globalThis.crypto;
  if (c2?.getRandomValues) c2.getRandomValues(bytes2);
  else for (let i = 0; i < 16; i++) bytes2[i] = Math.floor(Math.random() * 256);
  let rand = "";
  for (let i = 0; i < 16; i++) rand += CROCKFORD[bytes2[i] % 32];
  return time + rand;
}

// vendor/openpaper-core/src/model/patch.ts
var KEYED_PARTS = ["nodes", "pages", "comments"];
var WHOLE_PARTS = ["pageList", "tokens", "keyframes", "users"];
function applyKeyed(doc, change, part) {
  const records = { ...doc[part] };
  for (const id of change.remove) delete records[id];
  for (const r2 of change.upsert) records[r2.id] = r2;
  return records;
}
function applyPatch(doc, patch) {
  const next = { ...doc };
  for (const part of KEYED_PARTS) {
    const change = patch[part];
    if (change) next[part] = applyKeyed(doc, change, part);
  }
  for (const part of WHOLE_PARTS) {
    const value = patch[part];
    if (value !== void 0) next[part] = value;
  }
  if (patch.meta) {
    if (patch.meta.name !== void 0) next.name = patch.meta.name;
    if (patch.meta.counters !== void 0) {
      next.counters = {
        nodes: Math.max(doc.counters.nodes, patch.meta.counters.nodes),
        pages: Math.max(doc.counters.pages, patch.meta.counters.pages)
      };
    }
    if (patch.meta.updatedAt !== void 0) next.updatedAt = patch.meta.updatedAt;
  }
  return next;
}

// node_modules/culori/src/rgb/parseNumber.js
var parseNumber = (color2, len) => {
  if (typeof color2 !== "number") return;
  if (len === 3) {
    return {
      mode: "rgb",
      r: (color2 >> 8 & 15 | color2 >> 4 & 240) / 255,
      g: (color2 >> 4 & 15 | color2 & 240) / 255,
      b: (color2 & 15 | color2 << 4 & 240) / 255
    };
  }
  if (len === 4) {
    return {
      mode: "rgb",
      r: (color2 >> 12 & 15 | color2 >> 8 & 240) / 255,
      g: (color2 >> 8 & 15 | color2 >> 4 & 240) / 255,
      b: (color2 >> 4 & 15 | color2 & 240) / 255,
      alpha: (color2 & 15 | color2 << 4 & 240) / 255
    };
  }
  if (len === 6) {
    return {
      mode: "rgb",
      r: (color2 >> 16 & 255) / 255,
      g: (color2 >> 8 & 255) / 255,
      b: (color2 & 255) / 255
    };
  }
  if (len === 8) {
    return {
      mode: "rgb",
      r: (color2 >> 24 & 255) / 255,
      g: (color2 >> 16 & 255) / 255,
      b: (color2 >> 8 & 255) / 255,
      alpha: (color2 & 255) / 255
    };
  }
};
var parseNumber_default = parseNumber;

// node_modules/culori/src/colors/named.js
var named = {
  aliceblue: 15792383,
  antiquewhite: 16444375,
  aqua: 65535,
  aquamarine: 8388564,
  azure: 15794175,
  beige: 16119260,
  bisque: 16770244,
  black: 0,
  blanchedalmond: 16772045,
  blue: 255,
  blueviolet: 9055202,
  brown: 10824234,
  burlywood: 14596231,
  cadetblue: 6266528,
  chartreuse: 8388352,
  chocolate: 13789470,
  coral: 16744272,
  cornflowerblue: 6591981,
  cornsilk: 16775388,
  crimson: 14423100,
  cyan: 65535,
  darkblue: 139,
  darkcyan: 35723,
  darkgoldenrod: 12092939,
  darkgray: 11119017,
  darkgreen: 25600,
  darkgrey: 11119017,
  darkkhaki: 12433259,
  darkmagenta: 9109643,
  darkolivegreen: 5597999,
  darkorange: 16747520,
  darkorchid: 10040012,
  darkred: 9109504,
  darksalmon: 15308410,
  darkseagreen: 9419919,
  darkslateblue: 4734347,
  darkslategray: 3100495,
  darkslategrey: 3100495,
  darkturquoise: 52945,
  darkviolet: 9699539,
  deeppink: 16716947,
  deepskyblue: 49151,
  dimgray: 6908265,
  dimgrey: 6908265,
  dodgerblue: 2003199,
  firebrick: 11674146,
  floralwhite: 16775920,
  forestgreen: 2263842,
  fuchsia: 16711935,
  gainsboro: 14474460,
  ghostwhite: 16316671,
  gold: 16766720,
  goldenrod: 14329120,
  gray: 8421504,
  green: 32768,
  greenyellow: 11403055,
  grey: 8421504,
  honeydew: 15794160,
  hotpink: 16738740,
  indianred: 13458524,
  indigo: 4915330,
  ivory: 16777200,
  khaki: 15787660,
  lavender: 15132410,
  lavenderblush: 16773365,
  lawngreen: 8190976,
  lemonchiffon: 16775885,
  lightblue: 11393254,
  lightcoral: 15761536,
  lightcyan: 14745599,
  lightgoldenrodyellow: 16448210,
  lightgray: 13882323,
  lightgreen: 9498256,
  lightgrey: 13882323,
  lightpink: 16758465,
  lightsalmon: 16752762,
  lightseagreen: 2142890,
  lightskyblue: 8900346,
  lightslategray: 7833753,
  lightslategrey: 7833753,
  lightsteelblue: 11584734,
  lightyellow: 16777184,
  lime: 65280,
  limegreen: 3329330,
  linen: 16445670,
  magenta: 16711935,
  maroon: 8388608,
  mediumaquamarine: 6737322,
  mediumblue: 205,
  mediumorchid: 12211667,
  mediumpurple: 9662683,
  mediumseagreen: 3978097,
  mediumslateblue: 8087790,
  mediumspringgreen: 64154,
  mediumturquoise: 4772300,
  mediumvioletred: 13047173,
  midnightblue: 1644912,
  mintcream: 16121850,
  mistyrose: 16770273,
  moccasin: 16770229,
  navajowhite: 16768685,
  navy: 128,
  oldlace: 16643558,
  olive: 8421376,
  olivedrab: 7048739,
  orange: 16753920,
  orangered: 16729344,
  orchid: 14315734,
  palegoldenrod: 15657130,
  palegreen: 10025880,
  paleturquoise: 11529966,
  palevioletred: 14381203,
  papayawhip: 16773077,
  peachpuff: 16767673,
  peru: 13468991,
  pink: 16761035,
  plum: 14524637,
  powderblue: 11591910,
  purple: 8388736,
  // Added in CSS Colors Level 4:
  // https://drafts.csswg.org/css-color/#changes-from-3
  rebeccapurple: 6697881,
  red: 16711680,
  rosybrown: 12357519,
  royalblue: 4286945,
  saddlebrown: 9127187,
  salmon: 16416882,
  sandybrown: 16032864,
  seagreen: 3050327,
  seashell: 16774638,
  sienna: 10506797,
  silver: 12632256,
  skyblue: 8900331,
  slateblue: 6970061,
  slategray: 7372944,
  slategrey: 7372944,
  snow: 16775930,
  springgreen: 65407,
  steelblue: 4620980,
  tan: 13808780,
  teal: 32896,
  thistle: 14204888,
  tomato: 16737095,
  turquoise: 4251856,
  violet: 15631086,
  wheat: 16113331,
  white: 16777215,
  whitesmoke: 16119285,
  yellow: 16776960,
  yellowgreen: 10145074
};
var named_default = named;

// node_modules/culori/src/rgb/parseNamed.js
var parseNamed = (color2) => {
  return parseNumber_default(named_default[color2.toLowerCase()], 6);
};
var parseNamed_default = parseNamed;

// node_modules/culori/src/rgb/parseHex.js
var hex = /^#?([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})$/i;
var parseHex = (color2) => {
  let match;
  return (match = color2.match(hex)) ? parseNumber_default(parseInt(match[1], 16), match[1].length) : void 0;
};
var parseHex_default = parseHex;

// node_modules/culori/src/util/regex.js
var num2 = "([+-]?\\d*\\.?\\d+(?:[eE][+-]?\\d+)?)";
var num_none = `(?:${num2}|none)`;
var per = `${num2}%`;
var per_none = `(?:${num2}%|none)`;
var num_per = `(?:${num2}%|${num2})`;
var num_per_none = `(?:${num2}%|${num2}|none)`;
var hue = `(?:${num2}(deg|grad|rad|turn)|${num2})`;
var hue_none = `(?:${num2}(deg|grad|rad|turn)|${num2}|none)`;
var c = `\\s*,\\s*`;
var rx_num_per_none = new RegExp("^" + num_per_none + "$");

// node_modules/culori/src/rgb/parseRgbLegacy.js
var rgb_num_old = new RegExp(
  `^rgba?\\(\\s*${num2}${c}${num2}${c}${num2}\\s*(?:,\\s*${num_per}\\s*)?\\)$`
);
var rgb_per_old = new RegExp(
  `^rgba?\\(\\s*${per}${c}${per}${c}${per}\\s*(?:,\\s*${num_per}\\s*)?\\)$`
);
var parseRgbLegacy = (color2) => {
  let res = { mode: "rgb" };
  let match;
  if (match = color2.match(rgb_num_old)) {
    if (match[1] !== void 0) {
      res.r = match[1] / 255;
    }
    if (match[2] !== void 0) {
      res.g = match[2] / 255;
    }
    if (match[3] !== void 0) {
      res.b = match[3] / 255;
    }
  } else if (match = color2.match(rgb_per_old)) {
    if (match[1] !== void 0) {
      res.r = match[1] / 100;
    }
    if (match[2] !== void 0) {
      res.g = match[2] / 100;
    }
    if (match[3] !== void 0) {
      res.b = match[3] / 100;
    }
  } else {
    return void 0;
  }
  if (match[4] !== void 0) {
    res.alpha = Math.max(0, Math.min(1, match[4] / 100));
  } else if (match[5] !== void 0) {
    res.alpha = Math.max(0, Math.min(1, +match[5]));
  }
  return res;
};
var parseRgbLegacy_default = parseRgbLegacy;

// node_modules/culori/src/_prepare.js
var prepare = (color2, mode) => color2 === void 0 ? void 0 : typeof color2 !== "object" ? parse_default(color2) : color2.mode !== void 0 ? color2 : mode ? { ...color2, mode } : void 0;
var prepare_default = prepare;

// node_modules/culori/src/converter.js
var converter = (target_mode = "rgb") => (color2) => (color2 = prepare_default(color2, target_mode)) !== void 0 ? (
  // if the color's mode corresponds to our target mode
  color2.mode === target_mode ? (
    // then just return the color
    color2
  ) : (
    // otherwise check to see if we have a dedicated
    // converter for the target mode
    converters[color2.mode][target_mode] ? (
      // and return its result...
      converters[color2.mode][target_mode](color2)
    ) : (
      // ...otherwise pass through RGB as an intermediary step.
      // if the target mode is RGB...
      target_mode === "rgb" ? (
        // just return the RGB
        converters[color2.mode].rgb(color2)
      ) : (
        // otherwise convert color.mode -> RGB -> target_mode
        converters.rgb[target_mode](converters[color2.mode].rgb(color2))
      )
    )
  )
) : void 0;
var converter_default = converter;

// node_modules/culori/src/modes.js
var converters = {};
var modes = {};
var parsers = [];
var colorProfiles = {};
var identity = (v) => v;
var useMode = (definition29) => {
  converters[definition29.mode] = {
    ...converters[definition29.mode],
    ...definition29.toMode
  };
  Object.keys(definition29.fromMode || {}).forEach((k4) => {
    if (!converters[k4]) {
      converters[k4] = {};
    }
    converters[k4][definition29.mode] = definition29.fromMode[k4];
  });
  if (!definition29.ranges) {
    definition29.ranges = {};
  }
  if (!definition29.difference) {
    definition29.difference = {};
  }
  definition29.channels.forEach((channel) => {
    if (definition29.ranges[channel] === void 0) {
      definition29.ranges[channel] = [0, 1];
    }
    if (!definition29.interpolate[channel]) {
      throw new Error(`Missing interpolator for: ${channel}`);
    }
    if (typeof definition29.interpolate[channel] === "function") {
      definition29.interpolate[channel] = {
        use: definition29.interpolate[channel]
      };
    }
    if (!definition29.interpolate[channel].fixup) {
      definition29.interpolate[channel].fixup = identity;
    }
  });
  modes[definition29.mode] = definition29;
  (definition29.parse || []).forEach((parser) => {
    useParser(parser, definition29.mode);
  });
  return converter_default(definition29.mode);
};
var getMode = (mode) => modes[mode];
var useParser = (parser, mode) => {
  if (typeof parser === "string") {
    if (!mode) {
      throw new Error(`'mode' required when 'parser' is a string`);
    }
    colorProfiles[parser] = mode;
  } else if (typeof parser === "function") {
    if (parsers.indexOf(parser) < 0) {
      parsers.push(parser);
    }
  }
};

// node_modules/culori/src/parse.js
var IdentStartCodePoint = /[^\x00-\x7F]|[a-zA-Z_]/;
var IdentCodePoint = /[^\x00-\x7F]|[-\w]/;
var Tok = {
  Function: "function",
  Ident: "ident",
  Number: "number",
  Percentage: "percentage",
  ParenClose: ")",
  None: "none",
  Hue: "hue",
  Alpha: "alpha"
};
var _i = 0;
function is_num(chars) {
  let ch = chars[_i];
  let ch1 = chars[_i + 1];
  if (ch === "-" || ch === "+") {
    return /\d/.test(ch1) || ch1 === "." && /\d/.test(chars[_i + 2]);
  }
  if (ch === ".") {
    return /\d/.test(ch1);
  }
  return /\d/.test(ch);
}
function is_ident(chars) {
  if (_i >= chars.length) {
    return false;
  }
  let ch = chars[_i];
  if (IdentStartCodePoint.test(ch)) {
    return true;
  }
  if (ch === "-") {
    if (chars.length - _i < 2) {
      return false;
    }
    let ch1 = chars[_i + 1];
    if (ch1 === "-" || IdentStartCodePoint.test(ch1)) {
      return true;
    }
    return false;
  }
  return false;
}
var huenits = {
  deg: 1,
  rad: 180 / Math.PI,
  grad: 9 / 10,
  turn: 360
};
function num3(chars) {
  let value = "";
  if (chars[_i] === "-" || chars[_i] === "+") {
    value += chars[_i++];
  }
  value += digits(chars);
  if (chars[_i] === "." && /\d/.test(chars[_i + 1])) {
    value += chars[_i++] + digits(chars);
  }
  if (chars[_i] === "e" || chars[_i] === "E") {
    if ((chars[_i + 1] === "-" || chars[_i + 1] === "+") && /\d/.test(chars[_i + 2])) {
      value += chars[_i++] + chars[_i++] + digits(chars);
    } else if (/\d/.test(chars[_i + 1])) {
      value += chars[_i++] + digits(chars);
    }
  }
  if (is_ident(chars)) {
    let id = ident(chars);
    if (id === "deg" || id === "rad" || id === "turn" || id === "grad") {
      return { type: Tok.Hue, value: value * huenits[id] };
    }
    return void 0;
  }
  if (chars[_i] === "%") {
    _i++;
    return { type: Tok.Percentage, value: +value };
  }
  return { type: Tok.Number, value: +value };
}
function digits(chars) {
  let v = "";
  while (/\d/.test(chars[_i])) {
    v += chars[_i++];
  }
  return v;
}
function ident(chars) {
  let v = "";
  while (_i < chars.length && IdentCodePoint.test(chars[_i])) {
    v += chars[_i++];
  }
  return v;
}
function identlike(chars) {
  let v = ident(chars);
  if (chars[_i] === "(") {
    _i++;
    return { type: Tok.Function, value: v };
  }
  if (v === "none") {
    return { type: Tok.None, value: void 0 };
  }
  return { type: Tok.Ident, value: v };
}
function tokenize(str = "") {
  let chars = str.trim();
  let tokens = [];
  let ch;
  _i = 0;
  while (_i < chars.length) {
    ch = chars[_i++];
    if (ch === "\n" || ch === "	" || ch === " ") {
      while (_i < chars.length && (chars[_i] === "\n" || chars[_i] === "	" || chars[_i] === " ")) {
        _i++;
      }
      continue;
    }
    if (ch === ",") {
      return void 0;
    }
    if (ch === ")") {
      tokens.push({ type: Tok.ParenClose });
      continue;
    }
    if (ch === "+") {
      _i--;
      if (is_num(chars)) {
        tokens.push(num3(chars));
        continue;
      }
      return void 0;
    }
    if (ch === "-") {
      _i--;
      if (is_num(chars)) {
        tokens.push(num3(chars));
        continue;
      }
      if (is_ident(chars)) {
        tokens.push({ type: Tok.Ident, value: ident(chars) });
        continue;
      }
      return void 0;
    }
    if (ch === ".") {
      _i--;
      if (is_num(chars)) {
        tokens.push(num3(chars));
        continue;
      }
      return void 0;
    }
    if (ch === "/") {
      while (_i < chars.length && (chars[_i] === "\n" || chars[_i] === "	" || chars[_i] === " ")) {
        _i++;
      }
      let alpha;
      if (is_num(chars)) {
        alpha = num3(chars);
        if (alpha.type !== Tok.Hue) {
          tokens.push({ type: Tok.Alpha, value: alpha });
          continue;
        }
      }
      if (is_ident(chars)) {
        if (ident(chars) === "none") {
          tokens.push({
            type: Tok.Alpha,
            value: { type: Tok.None, value: void 0 }
          });
          continue;
        }
      }
      return void 0;
    }
    if (/\d/.test(ch)) {
      _i--;
      tokens.push(num3(chars));
      continue;
    }
    if (IdentStartCodePoint.test(ch)) {
      _i--;
      tokens.push(identlike(chars));
      continue;
    }
    return void 0;
  }
  return tokens;
}
function parseColorSyntax(tokens) {
  tokens._i = 0;
  let token = tokens[tokens._i++];
  if (!token || token.type !== Tok.Function || token.value !== "color") {
    return void 0;
  }
  token = tokens[tokens._i++];
  if (token.type !== Tok.Ident) {
    return void 0;
  }
  const mode = colorProfiles[token.value];
  if (!mode) {
    return void 0;
  }
  const res = { mode };
  const coords = consumeCoords(tokens, false);
  if (!coords) {
    return void 0;
  }
  const channels = getMode(mode).channels;
  for (let ii = 0, c2, ch; ii < channels.length; ii++) {
    c2 = coords[ii];
    ch = channels[ii];
    if (c2.type !== Tok.None) {
      res[ch] = c2.type === Tok.Number ? c2.value : c2.value / 100;
      if (ch === "alpha") {
        res[ch] = Math.max(0, Math.min(1, res[ch]));
      }
    }
  }
  return res;
}
function consumeCoords(tokens, includeHue) {
  const coords = [];
  let token;
  while (tokens._i < tokens.length) {
    token = tokens[tokens._i++];
    if (token.type === Tok.None || token.type === Tok.Number || token.type === Tok.Alpha || token.type === Tok.Percentage || includeHue && token.type === Tok.Hue) {
      coords.push(token);
      continue;
    }
    if (token.type === Tok.ParenClose) {
      if (tokens._i < tokens.length) {
        return void 0;
      }
      continue;
    }
    return void 0;
  }
  if (coords.length < 3 || coords.length > 4) {
    return void 0;
  }
  if (coords.length === 4) {
    if (coords[3].type !== Tok.Alpha) {
      return void 0;
    }
    coords[3] = coords[3].value;
  }
  if (coords.length === 3) {
    coords.push({ type: Tok.None, value: void 0 });
  }
  return coords.every((c2) => c2.type !== Tok.Alpha) ? coords : void 0;
}
function parseModernSyntax(tokens, includeHue) {
  tokens._i = 0;
  let token = tokens[tokens._i++];
  if (!token || token.type !== Tok.Function) {
    return void 0;
  }
  let coords = consumeCoords(tokens, includeHue);
  if (!coords) {
    return void 0;
  }
  coords.unshift(token.value);
  return coords;
}
var parse = (color2) => {
  if (typeof color2 !== "string") {
    return void 0;
  }
  const tokens = tokenize(color2);
  const parsed = tokens ? parseModernSyntax(tokens, true) : void 0;
  let result = void 0;
  let i = 0;
  let len = parsers.length;
  while (i < len) {
    if ((result = parsers[i++](color2, parsed)) !== void 0) {
      return result;
    }
  }
  return tokens ? parseColorSyntax(tokens) : void 0;
};
var parse_default = parse;

// node_modules/culori/src/rgb/parseRgb.js
function parseRgb(color2, parsed) {
  if (!parsed || parsed[0] !== "rgb" && parsed[0] !== "rgba") {
    return void 0;
  }
  const res = { mode: "rgb" };
  const [, r2, g, b, alpha] = parsed;
  if (r2.type === Tok.Hue || g.type === Tok.Hue || b.type === Tok.Hue) {
    return void 0;
  }
  if (r2.type !== Tok.None) {
    res.r = r2.type === Tok.Number ? r2.value / 255 : r2.value / 100;
  }
  if (g.type !== Tok.None) {
    res.g = g.type === Tok.Number ? g.value / 255 : g.value / 100;
  }
  if (b.type !== Tok.None) {
    res.b = b.type === Tok.Number ? b.value / 255 : b.value / 100;
  }
  if (alpha.type !== Tok.None) {
    res.alpha = Math.min(
      1,
      Math.max(
        0,
        alpha.type === Tok.Number ? alpha.value : alpha.value / 100
      )
    );
  }
  return res;
}
var parseRgb_default = parseRgb;

// node_modules/culori/src/rgb/parseTransparent.js
var parseTransparent = (c2) => c2 === "transparent" ? { mode: "rgb", r: 0, g: 0, b: 0, alpha: 0 } : void 0;
var parseTransparent_default = parseTransparent;

// node_modules/culori/src/interpolate/lerp.js
var lerp = (a, b, t) => a + t * (b - a);

// node_modules/culori/src/interpolate/piecewise.js
var get_classes = (arr) => {
  let classes = [];
  for (let i = 0; i < arr.length - 1; i++) {
    let a = arr[i];
    let b = arr[i + 1];
    if (a === void 0 && b === void 0) {
      classes.push(void 0);
    } else if (a !== void 0 && b !== void 0) {
      classes.push([a, b]);
    } else {
      classes.push(a !== void 0 ? [a, a] : [b, b]);
    }
  }
  return classes;
};
var interpolatorPiecewise = (interpolator) => (arr) => {
  let classes = get_classes(arr);
  return (t) => {
    let cls = t * classes.length;
    let idx = t >= 1 ? classes.length - 1 : Math.max(Math.floor(cls), 0);
    let pair = classes[idx];
    return pair === void 0 ? void 0 : interpolator(pair[0], pair[1], cls - idx);
  };
};

// node_modules/culori/src/interpolate/linear.js
var interpolatorLinear = interpolatorPiecewise(lerp);

// node_modules/culori/src/fixup/alpha.js
var fixupAlpha = (arr) => {
  let some_defined = false;
  let res = arr.map((v) => {
    if (v !== void 0) {
      some_defined = true;
      return v;
    }
    return 1;
  });
  return some_defined ? res : arr;
};

// node_modules/culori/src/rgb/definition.js
var definition = {
  mode: "rgb",
  channels: ["r", "g", "b", "alpha"],
  parse: [
    parseRgb_default,
    parseHex_default,
    parseRgbLegacy_default,
    parseNamed_default,
    parseTransparent_default,
    "srgb"
  ],
  serialize: "srgb",
  interpolate: {
    r: interpolatorLinear,
    g: interpolatorLinear,
    b: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  },
  gamut: true,
  white: { r: 1, g: 1, b: 1 },
  black: { r: 0, g: 0, b: 0 }
};
var definition_default = definition;

// node_modules/culori/src/a98/convertA98ToXyz65.js
var linearize = (v = 0) => Math.pow(Math.abs(v), 563 / 256) * Math.sign(v);
var convertA98ToXyz65 = (a982) => {
  let r2 = linearize(a982.r);
  let g = linearize(a982.g);
  let b = linearize(a982.b);
  let res = {
    mode: "xyz65",
    x: 0.5766690429101305 * r2 + 0.1855582379065463 * g + 0.1882286462349947 * b,
    y: 0.297344975250536 * r2 + 0.6273635662554661 * g + 0.0752914584939979 * b,
    z: 0.0270313613864123 * r2 + 0.0706888525358272 * g + 0.9913375368376386 * b
  };
  if (a982.alpha !== void 0) {
    res.alpha = a982.alpha;
  }
  return res;
};
var convertA98ToXyz65_default = convertA98ToXyz65;

// node_modules/culori/src/a98/convertXyz65ToA98.js
var gamma = (v) => Math.pow(Math.abs(v), 256 / 563) * Math.sign(v);
var convertXyz65ToA98 = ({ x, y, z, alpha }) => {
  if (x === void 0) x = 0;
  if (y === void 0) y = 0;
  if (z === void 0) z = 0;
  let res = {
    mode: "a98",
    r: gamma(
      x * 2.0415879038107465 - y * 0.5650069742788597 - 0.3447313507783297 * z
    ),
    g: gamma(
      x * -0.9692436362808798 + y * 1.8759675015077206 + 0.0415550574071756 * z
    ),
    b: gamma(
      x * 0.0134442806320312 - y * 0.1183623922310184 + 1.0151749943912058 * z
    )
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz65ToA98_default = convertXyz65ToA98;

// node_modules/culori/src/lrgb/convertRgbToLrgb.js
var fn = (c2 = 0) => {
  const abs2 = Math.abs(c2);
  if (abs2 <= 0.04045) {
    return c2 / 12.92;
  }
  return (Math.sign(c2) || 1) * Math.pow((abs2 + 0.055) / 1.055, 2.4);
};
var convertRgbToLrgb = ({ r: r2, g, b, alpha }) => {
  let res = {
    mode: "lrgb",
    r: fn(r2),
    g: fn(g),
    b: fn(b)
  };
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertRgbToLrgb_default = convertRgbToLrgb;

// node_modules/culori/src/xyz65/convertRgbToXyz65.js
var convertRgbToXyz65 = (rgb3) => {
  let { r: r2, g, b, alpha } = convertRgbToLrgb_default(rgb3);
  let res = {
    mode: "xyz65",
    x: 0.4123907992659593 * r2 + 0.357584339383878 * g + 0.1804807884018343 * b,
    y: 0.2126390058715102 * r2 + 0.715168678767756 * g + 0.0721923153607337 * b,
    z: 0.0193308187155918 * r2 + 0.119194779794626 * g + 0.9505321522496607 * b
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertRgbToXyz65_default = convertRgbToXyz65;

// node_modules/culori/src/lrgb/convertLrgbToRgb.js
var fn2 = (c2 = 0) => {
  const abs2 = Math.abs(c2);
  if (abs2 > 31308e-7) {
    return (Math.sign(c2) || 1) * (1.055 * Math.pow(abs2, 1 / 2.4) - 0.055);
  }
  return c2 * 12.92;
};
var convertLrgbToRgb = ({ r: r2, g, b, alpha }, mode = "rgb") => {
  let res = {
    mode,
    r: fn2(r2),
    g: fn2(g),
    b: fn2(b)
  };
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertLrgbToRgb_default = convertLrgbToRgb;

// node_modules/culori/src/xyz65/convertXyz65ToRgb.js
var convertXyz65ToRgb = ({ x, y, z, alpha }) => {
  if (x === void 0) x = 0;
  if (y === void 0) y = 0;
  if (z === void 0) z = 0;
  let res = convertLrgbToRgb_default({
    r: x * 3.2409699419045226 - y * 1.537383177570094 - 0.4986107602930034 * z,
    g: x * -0.9692436362808796 + y * 1.8759675015077204 + 0.0415550574071756 * z,
    b: x * 0.0556300796969936 - y * 0.2039769588889765 + 1.0569715142428784 * z
  });
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz65ToRgb_default = convertXyz65ToRgb;

// node_modules/culori/src/a98/definition.js
var definition2 = {
  ...definition_default,
  mode: "a98",
  parse: ["a98-rgb"],
  serialize: "a98-rgb",
  fromMode: {
    rgb: (color2) => convertXyz65ToA98_default(convertRgbToXyz65_default(color2)),
    xyz65: convertXyz65ToA98_default
  },
  toMode: {
    rgb: (color2) => convertXyz65ToRgb_default(convertA98ToXyz65_default(color2)),
    xyz65: convertA98ToXyz65_default
  }
};
var definition_default2 = definition2;

// node_modules/culori/src/util/normalizeHue.js
var normalizeHue = (hue3) => (hue3 = hue3 % 360) < 0 ? hue3 + 360 : hue3;
var normalizeHue_default = normalizeHue;

// node_modules/culori/src/fixup/hue.js
var hue2 = (hues, fn5) => {
  return hues.map((hue3, idx, arr) => {
    if (hue3 === void 0) {
      return hue3;
    }
    let normalized = normalizeHue_default(hue3);
    if (idx === 0 || hues[idx - 1] === void 0) {
      return normalized;
    }
    return fn5(normalized - normalizeHue_default(arr[idx - 1]));
  }).reduce((acc, curr) => {
    if (!acc.length || curr === void 0 || acc[acc.length - 1] === void 0) {
      acc.push(curr);
      return acc;
    }
    acc.push(curr + acc[acc.length - 1]);
    return acc;
  }, []);
};
var fixupHueShorter = (arr) => hue2(arr, (d) => Math.abs(d) <= 180 ? d : d - 360 * Math.sign(d));

// node_modules/culori/src/cubehelix/constants.js
var M = [-0.14861, 1.78277, -0.29227, -0.90649, 1.97294, 0];
var degToRad = Math.PI / 180;
var radToDeg = 180 / Math.PI;

// node_modules/culori/src/cubehelix/convertRgbToCubehelix.js
var DE = M[3] * M[4];
var BE = M[1] * M[4];
var BCAD = M[1] * M[2] - M[0] * M[3];
var convertRgbToCubehelix = ({ r: r2, g, b, alpha }) => {
  if (r2 === void 0) r2 = 0;
  if (g === void 0) g = 0;
  if (b === void 0) b = 0;
  let l = (BCAD * b + r2 * DE - g * BE) / (BCAD + DE - BE);
  let x = b - l;
  let y = (M[4] * (g - l) - M[2] * x) / M[3];
  let res = {
    mode: "cubehelix",
    l,
    s: l === 0 || l === 1 ? void 0 : Math.sqrt(x * x + y * y) / (M[4] * l * (1 - l))
  };
  if (res.s) res.h = Math.atan2(y, x) * radToDeg - 120;
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertRgbToCubehelix_default = convertRgbToCubehelix;

// node_modules/culori/src/cubehelix/convertCubehelixToRgb.js
var convertCubehelixToRgb = ({ h, s, l, alpha }) => {
  let res = { mode: "rgb" };
  h = (h === void 0 ? 0 : h + 120) * degToRad;
  if (l === void 0) l = 0;
  let amp = s === void 0 ? 0 : s * l * (1 - l);
  let cosh = Math.cos(h);
  let sinh = Math.sin(h);
  res.r = l + amp * (M[0] * cosh + M[1] * sinh);
  res.g = l + amp * (M[2] * cosh + M[3] * sinh);
  res.b = l + amp * (M[4] * cosh + M[5] * sinh);
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertCubehelixToRgb_default = convertCubehelixToRgb;

// node_modules/culori/src/difference.js
var differenceHueSaturation = (std, smp) => {
  if (std.h === void 0 || smp.h === void 0 || !std.s || !smp.s) {
    return 0;
  }
  let std_h = normalizeHue_default(std.h);
  let smp_h = normalizeHue_default(smp.h);
  let dH = Math.sin((smp_h - std_h + 360) / 2 * Math.PI / 180);
  return 2 * Math.sqrt(std.s * smp.s) * dH;
};
var differenceHueNaive = (std, smp) => {
  if (std.h === void 0 || smp.h === void 0) {
    return 0;
  }
  let std_h = normalizeHue_default(std.h);
  let smp_h = normalizeHue_default(smp.h);
  if (Math.abs(smp_h - std_h) > 180) {
    return std_h - (smp_h - 360 * Math.sign(smp_h - std_h));
  }
  return smp_h - std_h;
};
var differenceHueChroma = (std, smp) => {
  if (std.h === void 0 || smp.h === void 0 || !std.c || !smp.c) {
    return 0;
  }
  let std_h = normalizeHue_default(std.h);
  let smp_h = normalizeHue_default(smp.h);
  let dH = Math.sin((smp_h - std_h + 360) / 2 * Math.PI / 180);
  return 2 * Math.sqrt(std.c * smp.c) * dH;
};

// node_modules/culori/src/average.js
var averageAngle = (val) => {
  let sum = val.reduce(
    (sum2, val2) => {
      if (val2 !== void 0) {
        let rad = val2 * Math.PI / 180;
        sum2.sin += Math.sin(rad);
        sum2.cos += Math.cos(rad);
      }
      return sum2;
    },
    { sin: 0, cos: 0 }
  );
  let angle2 = Math.atan2(sum.sin, sum.cos) * 180 / Math.PI;
  return angle2 < 0 ? 360 + angle2 : angle2;
};

// node_modules/culori/src/cubehelix/definition.js
var definition3 = {
  mode: "cubehelix",
  channels: ["h", "s", "l", "alpha"],
  parse: ["--cubehelix"],
  serialize: "--cubehelix",
  ranges: {
    h: [0, 360],
    s: [0, 4.614],
    l: [0, 1]
  },
  fromMode: {
    rgb: convertRgbToCubehelix_default
  },
  toMode: {
    rgb: convertCubehelixToRgb_default
  },
  interpolate: {
    h: {
      use: interpolatorLinear,
      fixup: fixupHueShorter
    },
    s: interpolatorLinear,
    l: interpolatorLinear,
    alpha: {
      use: interpolatorLinear,
      fixup: fixupAlpha
    }
  },
  difference: {
    h: differenceHueSaturation
  },
  average: {
    h: averageAngle
  }
};
var definition_default3 = definition3;

// node_modules/culori/src/lch/convertLabToLch.js
var convertLabToLch = ({ l, a, b, alpha }, mode = "lch") => {
  if (a === void 0) a = 0;
  if (b === void 0) b = 0;
  let c2 = Math.sqrt(a * a + b * b);
  let res = { mode, l, c: c2 };
  if (c2) res.h = normalizeHue_default(Math.atan2(b, a) * 180 / Math.PI);
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertLabToLch_default = convertLabToLch;

// node_modules/culori/src/lch/convertLchToLab.js
var convertLchToLab = ({ l, c: c2, h, alpha }, mode = "lab") => {
  if (h === void 0) h = 0;
  let res = {
    mode,
    l,
    a: c2 ? c2 * Math.cos(h / 180 * Math.PI) : 0,
    b: c2 ? c2 * Math.sin(h / 180 * Math.PI) : 0
  };
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertLchToLab_default = convertLchToLab;

// node_modules/culori/src/xyz65/constants.js
var k = Math.pow(29, 3) / Math.pow(3, 3);
var e = Math.pow(6, 3) / Math.pow(29, 3);

// node_modules/culori/src/constants.js
var D50 = {
  X: 0.3457 / 0.3585,
  Y: 1,
  Z: (1 - 0.3457 - 0.3585) / 0.3585
};
var D65 = {
  X: 0.3127 / 0.329,
  Y: 1,
  Z: (1 - 0.3127 - 0.329) / 0.329
};
var k2 = Math.pow(29, 3) / Math.pow(3, 3);
var e2 = Math.pow(6, 3) / Math.pow(29, 3);

// node_modules/culori/src/lab65/convertLab65ToXyz65.js
var fn3 = (v) => Math.pow(v, 3) > e ? Math.pow(v, 3) : (116 * v - 16) / k;
var convertLab65ToXyz65 = ({ l, a, b, alpha }) => {
  if (l === void 0) l = 0;
  if (a === void 0) a = 0;
  if (b === void 0) b = 0;
  let fy = (l + 16) / 116;
  let fx = a / 500 + fy;
  let fz = fy - b / 200;
  let res = {
    mode: "xyz65",
    x: fn3(fx) * D65.X,
    y: fn3(fy) * D65.Y,
    z: fn3(fz) * D65.Z
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertLab65ToXyz65_default = convertLab65ToXyz65;

// node_modules/culori/src/lab65/convertLab65ToRgb.js
var convertLab65ToRgb = (lab2) => convertXyz65ToRgb_default(convertLab65ToXyz65_default(lab2));
var convertLab65ToRgb_default = convertLab65ToRgb;

// node_modules/culori/src/lab65/convertXyz65ToLab65.js
var f = (value) => value > e ? Math.cbrt(value) : (k * value + 16) / 116;
var convertXyz65ToLab65 = ({ x, y, z, alpha }) => {
  if (x === void 0) x = 0;
  if (y === void 0) y = 0;
  if (z === void 0) z = 0;
  let f0 = f(x / D65.X);
  let f1 = f(y / D65.Y);
  let f22 = f(z / D65.Z);
  let res = {
    mode: "lab65",
    l: 116 * f1 - 16,
    a: 500 * (f0 - f1),
    b: 200 * (f1 - f22)
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz65ToLab65_default = convertXyz65ToLab65;

// node_modules/culori/src/lab65/convertRgbToLab65.js
var convertRgbToLab65 = (rgb3) => {
  let res = convertXyz65ToLab65_default(convertRgbToXyz65_default(rgb3));
  if (rgb3.r === rgb3.b && rgb3.b === rgb3.g) {
    res.a = res.b = 0;
  }
  return res;
};
var convertRgbToLab65_default = convertRgbToLab65;

// node_modules/culori/src/dlch/constants.js
var kE = 1;
var kCH = 1;
var \u03B8 = 26 / 180 * Math.PI;
var cos\u03B8 = Math.cos(\u03B8);
var sin\u03B8 = Math.sin(\u03B8);
var factor = 100 / Math.log(139 / 100);

// node_modules/culori/src/dlch/convertDlchToLab65.js
var convertDlchToLab65 = ({ l, c: c2, h, alpha }) => {
  if (l === void 0) l = 0;
  if (c2 === void 0) c2 = 0;
  if (h === void 0) h = 0;
  let res = {
    mode: "lab65",
    l: (Math.exp(l * kE / factor) - 1) / 39e-4
  };
  let G = (Math.exp(0.0435 * c2 * kCH * kE) - 1) / 0.075;
  let e4 = G * Math.cos(h / 180 * Math.PI - \u03B8);
  let f3 = G * Math.sin(h / 180 * Math.PI - \u03B8);
  res.a = e4 * cos\u03B8 - f3 / 0.83 * sin\u03B8;
  res.b = e4 * sin\u03B8 + f3 / 0.83 * cos\u03B8;
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertDlchToLab65_default = convertDlchToLab65;

// node_modules/culori/src/dlch/convertLab65ToDlch.js
var convertLab65ToDlch = ({ l, a, b, alpha }) => {
  if (l === void 0) l = 0;
  if (a === void 0) a = 0;
  if (b === void 0) b = 0;
  let e4 = a * cos\u03B8 + b * sin\u03B8;
  let f3 = 0.83 * (b * cos\u03B8 - a * sin\u03B8);
  let G = Math.sqrt(e4 * e4 + f3 * f3);
  let res = {
    mode: "dlch",
    l: factor / kE * Math.log(1 + 39e-4 * l),
    c: Math.log(1 + 0.075 * G) / (0.0435 * kCH * kE)
  };
  if (res.c) {
    res.h = normalizeHue_default((Math.atan2(f3, e4) + \u03B8) / Math.PI * 180);
  }
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertLab65ToDlch_default = convertLab65ToDlch;

// node_modules/culori/src/dlab/definition.js
var convertDlabToLab65 = (c2) => convertDlchToLab65_default(convertLabToLch_default(c2, "dlch"));
var convertLab65ToDlab = (c2) => convertLchToLab_default(convertLab65ToDlch_default(c2), "dlab");
var definition4 = {
  mode: "dlab",
  parse: ["--din99o-lab"],
  serialize: "--din99o-lab",
  toMode: {
    lab65: convertDlabToLab65,
    rgb: (c2) => convertLab65ToRgb_default(convertDlabToLab65(c2))
  },
  fromMode: {
    lab65: convertLab65ToDlab,
    rgb: (c2) => convertLab65ToDlab(convertRgbToLab65_default(c2))
  },
  channels: ["l", "a", "b", "alpha"],
  ranges: {
    l: [0, 100],
    a: [-40.09, 45.501],
    b: [-40.469, 44.344]
  },
  interpolate: {
    l: interpolatorLinear,
    a: interpolatorLinear,
    b: interpolatorLinear,
    alpha: {
      use: interpolatorLinear,
      fixup: fixupAlpha
    }
  }
};
var definition_default4 = definition4;

// node_modules/culori/src/dlch/definition.js
var definition5 = {
  mode: "dlch",
  parse: ["--din99o-lch"],
  serialize: "--din99o-lch",
  toMode: {
    lab65: convertDlchToLab65_default,
    dlab: (c2) => convertLchToLab_default(c2, "dlab"),
    rgb: (c2) => convertLab65ToRgb_default(convertDlchToLab65_default(c2))
  },
  fromMode: {
    lab65: convertLab65ToDlch_default,
    dlab: (c2) => convertLabToLch_default(c2, "dlch"),
    rgb: (c2) => convertLab65ToDlch_default(convertRgbToLab65_default(c2))
  },
  channels: ["l", "c", "h", "alpha"],
  ranges: {
    l: [0, 100],
    c: [0, 51.484],
    h: [0, 360]
  },
  interpolate: {
    l: interpolatorLinear,
    c: interpolatorLinear,
    h: {
      use: interpolatorLinear,
      fixup: fixupHueShorter
    },
    alpha: {
      use: interpolatorLinear,
      fixup: fixupAlpha
    }
  },
  difference: {
    h: differenceHueChroma
  },
  average: {
    h: averageAngle
  }
};
var definition_default5 = definition5;

// node_modules/culori/src/hsi/convertHsiToRgb.js
function convertHsiToRgb({ h, s, i, alpha }) {
  h = normalizeHue_default(h !== void 0 ? h : 0);
  if (s === void 0) s = 0;
  if (i === void 0) i = 0;
  let f3 = Math.abs(h / 60 % 2 - 1);
  let res;
  switch (Math.floor(h / 60)) {
    case 0:
      res = {
        r: i * (1 + s * (3 / (2 - f3) - 1)),
        g: i * (1 + s * (3 * (1 - f3) / (2 - f3) - 1)),
        b: i * (1 - s)
      };
      break;
    case 1:
      res = {
        r: i * (1 + s * (3 * (1 - f3) / (2 - f3) - 1)),
        g: i * (1 + s * (3 / (2 - f3) - 1)),
        b: i * (1 - s)
      };
      break;
    case 2:
      res = {
        r: i * (1 - s),
        g: i * (1 + s * (3 / (2 - f3) - 1)),
        b: i * (1 + s * (3 * (1 - f3) / (2 - f3) - 1))
      };
      break;
    case 3:
      res = {
        r: i * (1 - s),
        g: i * (1 + s * (3 * (1 - f3) / (2 - f3) - 1)),
        b: i * (1 + s * (3 / (2 - f3) - 1))
      };
      break;
    case 4:
      res = {
        r: i * (1 + s * (3 * (1 - f3) / (2 - f3) - 1)),
        g: i * (1 - s),
        b: i * (1 + s * (3 / (2 - f3) - 1))
      };
      break;
    case 5:
      res = {
        r: i * (1 + s * (3 / (2 - f3) - 1)),
        g: i * (1 - s),
        b: i * (1 + s * (3 * (1 - f3) / (2 - f3) - 1))
      };
      break;
    default:
      res = { r: i * (1 - s), g: i * (1 - s), b: i * (1 - s) };
  }
  res.mode = "rgb";
  if (alpha !== void 0) res.alpha = alpha;
  return res;
}

// node_modules/culori/src/hsi/convertRgbToHsi.js
function convertRgbToHsi({ r: r2, g, b, alpha }) {
  if (r2 === void 0) r2 = 0;
  if (g === void 0) g = 0;
  if (b === void 0) b = 0;
  let M3 = Math.max(r2, g, b), m = Math.min(r2, g, b);
  let res = {
    mode: "hsi",
    s: r2 + g + b === 0 ? 0 : 1 - 3 * m / (r2 + g + b),
    i: (r2 + g + b) / 3
  };
  if (M3 - m !== 0)
    res.h = (M3 === r2 ? (g - b) / (M3 - m) + (g < b) * 6 : M3 === g ? (b - r2) / (M3 - m) + 2 : (r2 - g) / (M3 - m) + 4) * 60;
  if (alpha !== void 0) res.alpha = alpha;
  return res;
}

// node_modules/culori/src/hsi/definition.js
var definition6 = {
  mode: "hsi",
  toMode: {
    rgb: convertHsiToRgb
  },
  parse: ["--hsi"],
  serialize: "--hsi",
  fromMode: {
    rgb: convertRgbToHsi
  },
  channels: ["h", "s", "i", "alpha"],
  ranges: {
    h: [0, 360]
  },
  gamut: "rgb",
  interpolate: {
    h: { use: interpolatorLinear, fixup: fixupHueShorter },
    s: interpolatorLinear,
    i: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  },
  difference: {
    h: differenceHueSaturation
  },
  average: {
    h: averageAngle
  }
};
var definition_default6 = definition6;

// node_modules/culori/src/hsl/convertHslToRgb.js
function convertHslToRgb({ h, s, l, alpha }) {
  h = normalizeHue_default(h !== void 0 ? h : 0);
  if (s === void 0) s = 0;
  if (l === void 0) l = 0;
  let m1 = l + s * (l < 0.5 ? l : 1 - l);
  let m2 = m1 - (m1 - l) * 2 * Math.abs(h / 60 % 2 - 1);
  let res;
  switch (Math.floor(h / 60)) {
    case 0:
      res = { r: m1, g: m2, b: 2 * l - m1 };
      break;
    case 1:
      res = { r: m2, g: m1, b: 2 * l - m1 };
      break;
    case 2:
      res = { r: 2 * l - m1, g: m1, b: m2 };
      break;
    case 3:
      res = { r: 2 * l - m1, g: m2, b: m1 };
      break;
    case 4:
      res = { r: m2, g: 2 * l - m1, b: m1 };
      break;
    case 5:
      res = { r: m1, g: 2 * l - m1, b: m2 };
      break;
    default:
      res = { r: 2 * l - m1, g: 2 * l - m1, b: 2 * l - m1 };
  }
  res.mode = "rgb";
  if (alpha !== void 0) res.alpha = alpha;
  return res;
}

// node_modules/culori/src/hsl/convertRgbToHsl.js
function convertRgbToHsl({ r: r2, g, b, alpha }) {
  if (r2 === void 0) r2 = 0;
  if (g === void 0) g = 0;
  if (b === void 0) b = 0;
  let M3 = Math.max(r2, g, b), m = Math.min(r2, g, b);
  let res = {
    mode: "hsl",
    s: M3 === m ? 0 : (M3 - m) / (1 - Math.abs(M3 + m - 1)),
    l: 0.5 * (M3 + m)
  };
  if (M3 - m !== 0)
    res.h = (M3 === r2 ? (g - b) / (M3 - m) + (g < b) * 6 : M3 === g ? (b - r2) / (M3 - m) + 2 : (r2 - g) / (M3 - m) + 4) * 60;
  if (alpha !== void 0) res.alpha = alpha;
  return res;
}

// node_modules/culori/src/util/hue.js
var hueToDeg = (val, unit) => {
  switch (unit) {
    case "deg":
      return +val;
    case "rad":
      return val / Math.PI * 180;
    case "grad":
      return val / 10 * 9;
    case "turn":
      return val * 360;
  }
};
var hue_default = hueToDeg;

// node_modules/culori/src/hsl/parseHslLegacy.js
var hsl_old = new RegExp(
  `^hsla?\\(\\s*${hue}${c}${per}${c}${per}\\s*(?:,\\s*${num_per}\\s*)?\\)$`
);
var parseHslLegacy = (color2) => {
  let match = color2.match(hsl_old);
  if (!match) return;
  let res = { mode: "hsl" };
  if (match[3] !== void 0) {
    res.h = +match[3];
  } else if (match[1] !== void 0 && match[2] !== void 0) {
    res.h = hue_default(match[1], match[2]);
  }
  if (match[4] !== void 0) {
    res.s = Math.min(Math.max(0, match[4] / 100), 1);
  }
  if (match[5] !== void 0) {
    res.l = Math.min(Math.max(0, match[5] / 100), 1);
  }
  if (match[6] !== void 0) {
    res.alpha = Math.max(0, Math.min(1, match[6] / 100));
  } else if (match[7] !== void 0) {
    res.alpha = Math.max(0, Math.min(1, +match[7]));
  }
  return res;
};
var parseHslLegacy_default = parseHslLegacy;

// node_modules/culori/src/hsl/parseHsl.js
function parseHsl(color2, parsed) {
  if (!parsed || parsed[0] !== "hsl" && parsed[0] !== "hsla") {
    return void 0;
  }
  const res = { mode: "hsl" };
  const [, h, s, l, alpha] = parsed;
  if (h.type !== Tok.None) {
    if (h.type === Tok.Percentage) {
      return void 0;
    }
    res.h = h.value;
  }
  if (s.type !== Tok.None) {
    if (s.type === Tok.Hue) {
      return void 0;
    }
    res.s = s.value / 100;
  }
  if (l.type !== Tok.None) {
    if (l.type === Tok.Hue) {
      return void 0;
    }
    res.l = l.value / 100;
  }
  if (alpha.type !== Tok.None) {
    res.alpha = Math.min(
      1,
      Math.max(
        0,
        alpha.type === Tok.Number ? alpha.value : alpha.value / 100
      )
    );
  }
  return res;
}
var parseHsl_default = parseHsl;

// node_modules/culori/src/hsl/definition.js
var definition7 = {
  mode: "hsl",
  toMode: {
    rgb: convertHslToRgb
  },
  fromMode: {
    rgb: convertRgbToHsl
  },
  channels: ["h", "s", "l", "alpha"],
  ranges: {
    h: [0, 360]
  },
  gamut: "rgb",
  parse: [parseHsl_default, parseHslLegacy_default],
  serialize: (c2) => `hsl(${c2.h !== void 0 ? c2.h : "none"} ${c2.s !== void 0 ? c2.s * 100 + "%" : "none"} ${c2.l !== void 0 ? c2.l * 100 + "%" : "none"}${c2.alpha < 1 ? ` / ${c2.alpha}` : ""})`,
  interpolate: {
    h: { use: interpolatorLinear, fixup: fixupHueShorter },
    s: interpolatorLinear,
    l: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  },
  difference: {
    h: differenceHueSaturation
  },
  average: {
    h: averageAngle
  }
};
var definition_default7 = definition7;

// node_modules/culori/src/hsv/convertHsvToRgb.js
function convertHsvToRgb({ h, s, v, alpha }) {
  h = normalizeHue_default(h !== void 0 ? h : 0);
  if (s === void 0) s = 0;
  if (v === void 0) v = 0;
  let f3 = Math.abs(h / 60 % 2 - 1);
  let res;
  switch (Math.floor(h / 60)) {
    case 0:
      res = { r: v, g: v * (1 - s * f3), b: v * (1 - s) };
      break;
    case 1:
      res = { r: v * (1 - s * f3), g: v, b: v * (1 - s) };
      break;
    case 2:
      res = { r: v * (1 - s), g: v, b: v * (1 - s * f3) };
      break;
    case 3:
      res = { r: v * (1 - s), g: v * (1 - s * f3), b: v };
      break;
    case 4:
      res = { r: v * (1 - s * f3), g: v * (1 - s), b: v };
      break;
    case 5:
      res = { r: v, g: v * (1 - s), b: v * (1 - s * f3) };
      break;
    default:
      res = { r: v * (1 - s), g: v * (1 - s), b: v * (1 - s) };
  }
  res.mode = "rgb";
  if (alpha !== void 0) res.alpha = alpha;
  return res;
}

// node_modules/culori/src/hsv/convertRgbToHsv.js
function convertRgbToHsv({ r: r2, g, b, alpha }) {
  if (r2 === void 0) r2 = 0;
  if (g === void 0) g = 0;
  if (b === void 0) b = 0;
  let M3 = Math.max(r2, g, b), m = Math.min(r2, g, b);
  let res = {
    mode: "hsv",
    s: M3 === 0 ? 0 : 1 - m / M3,
    v: M3
  };
  if (M3 - m !== 0)
    res.h = (M3 === r2 ? (g - b) / (M3 - m) + (g < b) * 6 : M3 === g ? (b - r2) / (M3 - m) + 2 : (r2 - g) / (M3 - m) + 4) * 60;
  if (alpha !== void 0) res.alpha = alpha;
  return res;
}

// node_modules/culori/src/hsv/definition.js
var definition8 = {
  mode: "hsv",
  toMode: {
    rgb: convertHsvToRgb
  },
  parse: ["--hsv"],
  serialize: "--hsv",
  fromMode: {
    rgb: convertRgbToHsv
  },
  channels: ["h", "s", "v", "alpha"],
  ranges: {
    h: [0, 360]
  },
  gamut: "rgb",
  interpolate: {
    h: { use: interpolatorLinear, fixup: fixupHueShorter },
    s: interpolatorLinear,
    v: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  },
  difference: {
    h: differenceHueSaturation
  },
  average: {
    h: averageAngle
  }
};
var definition_default8 = definition8;

// node_modules/culori/src/hwb/convertHwbToRgb.js
function convertHwbToRgb({ h, w, b, alpha }) {
  if (w === void 0) w = 0;
  if (b === void 0) b = 0;
  if (w + b > 1) {
    let s = w + b;
    w /= s;
    b /= s;
  }
  return convertHsvToRgb({
    h,
    s: b === 1 ? 1 : 1 - w / (1 - b),
    v: 1 - b,
    alpha
  });
}

// node_modules/culori/src/hwb/convertRgbToHwb.js
function convertRgbToHwb(rgba) {
  let hsv2 = convertRgbToHsv(rgba);
  if (hsv2 === void 0) return void 0;
  let s = hsv2.s !== void 0 ? hsv2.s : 0;
  let v = hsv2.v !== void 0 ? hsv2.v : 0;
  let res = {
    mode: "hwb",
    w: (1 - s) * v,
    b: 1 - v
  };
  if (hsv2.h !== void 0) res.h = hsv2.h;
  if (hsv2.alpha !== void 0) res.alpha = hsv2.alpha;
  return res;
}

// node_modules/culori/src/hwb/parseHwb.js
function ParseHwb(color2, parsed) {
  if (!parsed || parsed[0] !== "hwb") {
    return void 0;
  }
  const res = { mode: "hwb" };
  const [, h, w, b, alpha] = parsed;
  if (h.type !== Tok.None) {
    if (h.type === Tok.Percentage) {
      return void 0;
    }
    res.h = h.value;
  }
  if (w.type !== Tok.None) {
    if (w.type === Tok.Hue) {
      return void 0;
    }
    res.w = w.value / 100;
  }
  if (b.type !== Tok.None) {
    if (b.type === Tok.Hue) {
      return void 0;
    }
    res.b = b.value / 100;
  }
  if (alpha.type !== Tok.None) {
    res.alpha = Math.min(
      1,
      Math.max(
        0,
        alpha.type === Tok.Number ? alpha.value : alpha.value / 100
      )
    );
  }
  return res;
}
var parseHwb_default = ParseHwb;

// node_modules/culori/src/hwb/definition.js
var definition9 = {
  mode: "hwb",
  toMode: {
    rgb: convertHwbToRgb
  },
  fromMode: {
    rgb: convertRgbToHwb
  },
  channels: ["h", "w", "b", "alpha"],
  ranges: {
    h: [0, 360]
  },
  gamut: "rgb",
  parse: [parseHwb_default],
  serialize: (c2) => `hwb(${c2.h !== void 0 ? c2.h : "none"} ${c2.w !== void 0 ? c2.w * 100 + "%" : "none"} ${c2.b !== void 0 ? c2.b * 100 + "%" : "none"}${c2.alpha < 1 ? ` / ${c2.alpha}` : ""})`,
  interpolate: {
    h: { use: interpolatorLinear, fixup: fixupHueShorter },
    w: interpolatorLinear,
    b: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  },
  difference: {
    h: differenceHueNaive
  },
  average: {
    h: averageAngle
  }
};
var definition_default9 = definition9;

// node_modules/culori/src/hdr/constants.js
var YW = 203;

// node_modules/culori/src/hdr/transfer.js
var M1 = 0.1593017578125;
var M2 = 78.84375;
var C1 = 0.8359375;
var C2 = 18.8515625;
var C3 = 18.6875;
function transferPqDecode(v) {
  if (v < 0) return 0;
  const c2 = Math.pow(v, 1 / M2);
  return 1e4 * Math.pow(Math.max(0, c2 - C1) / (C2 - C3 * c2), 1 / M1);
}
function transferPqEncode(v) {
  if (v < 0) return 0;
  const c2 = Math.pow(v / 1e4, M1);
  return Math.pow((C1 + C2 * c2) / (1 + C3 * c2), M2);
}

// node_modules/culori/src/itp/convertItpToXyz65.js
var toRel = (c2) => Math.max(c2 / YW, 0);
var convertItpToXyz65 = ({ i, t, p: p4, alpha }) => {
  if (i === void 0) i = 0;
  if (t === void 0) t = 0;
  if (p4 === void 0) p4 = 0;
  const l = transferPqDecode(
    i + 0.008609037037932761 * t + 0.11102962500302593 * p4
  );
  const m = transferPqDecode(
    i - 0.00860903703793275 * t - 0.11102962500302599 * p4
  );
  const s = transferPqDecode(
    i + 0.5600313357106791 * t - 0.32062717498731885 * p4
  );
  const res = {
    mode: "xyz65",
    x: toRel(
      2.070152218389422 * l - 1.3263473389671556 * m + 0.2066510476294051 * s
    ),
    y: toRel(
      0.3647385209748074 * l + 0.680566024947227 * m - 0.0453045459220346 * s
    ),
    z: toRel(
      -0.049747207535812 * l - 0.0492609666966138 * m + 1.1880659249923042 * s
    )
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertItpToXyz65_default = convertItpToXyz65;

// node_modules/culori/src/itp/convertXyz65ToItp.js
var toAbs = (c2 = 0) => Math.max(c2 * YW, 0);
var convertXyz65ToItp = ({ x, y, z, alpha }) => {
  const absX = toAbs(x);
  const absY = toAbs(y);
  const absZ = toAbs(z);
  const l = transferPqEncode(
    0.3592832590121217 * absX + 0.6976051147779502 * absY - 0.0358915932320289 * absZ
  );
  const m = transferPqEncode(
    -0.1920808463704995 * absX + 1.1004767970374323 * absY + 0.0753748658519118 * absZ
  );
  const s = transferPqEncode(
    0.0070797844607477 * absX + 0.0748396662186366 * absY + 0.8433265453898765 * absZ
  );
  const i = 0.5 * l + 0.5 * m;
  const t = 1.61376953125 * l - 3.323486328125 * m + 1.709716796875 * s;
  const p4 = 4.378173828125 * l - 4.24560546875 * m - 0.132568359375 * s;
  const res = { mode: "itp", i, t, p: p4 };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz65ToItp_default = convertXyz65ToItp;

// node_modules/culori/src/itp/definition.js
var definition10 = {
  mode: "itp",
  channels: ["i", "t", "p", "alpha"],
  parse: ["--ictcp"],
  serialize: "--ictcp",
  toMode: {
    xyz65: convertItpToXyz65_default,
    rgb: (color2) => convertXyz65ToRgb_default(convertItpToXyz65_default(color2))
  },
  fromMode: {
    xyz65: convertXyz65ToItp_default,
    rgb: (color2) => convertXyz65ToItp_default(convertRgbToXyz65_default(color2))
  },
  ranges: {
    i: [0, 0.581],
    t: [-0.369, 0.272],
    p: [-0.164, 0.331]
  },
  interpolate: {
    i: interpolatorLinear,
    t: interpolatorLinear,
    p: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  }
};
var definition_default10 = definition10;

// node_modules/culori/src/jab/convertXyz65ToJab.js
var p = 134.03437499999998;
var d0 = 16295499532821565e-27;
var jabPqEncode = (v) => {
  if (v < 0) return 0;
  let vn3 = Math.pow(v / 1e4, M1);
  return Math.pow((C1 + C2 * vn3) / (1 + C3 * vn3), p);
};
var abs = (v = 0) => Math.max(v * 203, 0);
var convertXyz65ToJab = ({ x, y, z, alpha }) => {
  x = abs(x);
  y = abs(y);
  z = abs(z);
  let xp = 1.15 * x - 0.15 * z;
  let yp = 0.66 * y + 0.34 * x;
  let l = jabPqEncode(0.41478972 * xp + 0.579999 * yp + 0.014648 * z);
  let m = jabPqEncode(-0.20151 * xp + 1.120649 * yp + 0.0531008 * z);
  let s = jabPqEncode(-0.0166008 * xp + 0.2648 * yp + 0.6684799 * z);
  let i = (l + m) / 2;
  let res = {
    mode: "jab",
    j: 0.44 * i / (1 - 0.56 * i) - d0,
    a: 3.524 * l - 4.066708 * m + 0.542708 * s,
    b: 0.199076 * l + 1.096799 * m - 1.295875 * s
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz65ToJab_default = convertXyz65ToJab;

// node_modules/culori/src/jab/convertJabToXyz65.js
var p2 = 134.03437499999998;
var d02 = 16295499532821565e-27;
var jabPqDecode = (v) => {
  if (v < 0) return 0;
  let vp = Math.pow(v, 1 / p2);
  return 1e4 * Math.pow((C1 - vp) / (C3 * vp - C2), 1 / M1);
};
var rel = (v) => v / 203;
var convertJabToXyz65 = ({ j, a, b, alpha }) => {
  if (j === void 0) j = 0;
  if (a === void 0) a = 0;
  if (b === void 0) b = 0;
  let i = (j + d02) / (0.44 + 0.56 * (j + d02));
  let l = jabPqDecode(i + 0.13860504 * a + 0.058047316 * b);
  let m = jabPqDecode(i - 0.13860504 * a - 0.058047316 * b);
  let s = jabPqDecode(i - 0.096019242 * a - 0.8118919 * b);
  let res = {
    mode: "xyz65",
    x: rel(
      1.661373024652174 * l - 0.914523081304348 * m + 0.23136208173913045 * s
    ),
    y: rel(
      -0.3250758611844533 * l + 1.571847026732543 * m - 0.21825383453227928 * s
    ),
    z: rel(-0.090982811 * l - 0.31272829 * m + 1.5227666 * s)
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertJabToXyz65_default = convertJabToXyz65;

// node_modules/culori/src/jab/convertRgbToJab.js
var convertRgbToJab = (rgb3) => {
  let res = convertXyz65ToJab_default(convertRgbToXyz65_default(rgb3));
  if (rgb3.r === rgb3.b && rgb3.b === rgb3.g) {
    res.a = res.b = 0;
  }
  return res;
};
var convertRgbToJab_default = convertRgbToJab;

// node_modules/culori/src/jab/convertJabToRgb.js
var convertJabToRgb = (color2) => convertXyz65ToRgb_default(convertJabToXyz65_default(color2));
var convertJabToRgb_default = convertJabToRgb;

// node_modules/culori/src/jab/definition.js
var definition11 = {
  mode: "jab",
  channels: ["j", "a", "b", "alpha"],
  parse: ["--jzazbz"],
  serialize: "--jzazbz",
  fromMode: {
    rgb: convertRgbToJab_default,
    xyz65: convertXyz65ToJab_default
  },
  toMode: {
    rgb: convertJabToRgb_default,
    xyz65: convertJabToXyz65_default
  },
  ranges: {
    j: [0, 0.222],
    a: [-0.109, 0.129],
    b: [-0.185, 0.134]
  },
  interpolate: {
    j: interpolatorLinear,
    a: interpolatorLinear,
    b: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  }
};
var definition_default11 = definition11;

// node_modules/culori/src/jch/convertJabToJch.js
var convertJabToJch = ({ j, a, b, alpha }) => {
  if (a === void 0) a = 0;
  if (b === void 0) b = 0;
  let c2 = Math.sqrt(a * a + b * b);
  let res = {
    mode: "jch",
    j,
    c: c2
  };
  if (c2) {
    res.h = normalizeHue_default(Math.atan2(b, a) * 180 / Math.PI);
  }
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertJabToJch_default = convertJabToJch;

// node_modules/culori/src/jch/convertJchToJab.js
var convertJchToJab = ({ j, c: c2, h, alpha }) => {
  if (h === void 0) h = 0;
  let res = {
    mode: "jab",
    j,
    a: c2 ? c2 * Math.cos(h / 180 * Math.PI) : 0,
    b: c2 ? c2 * Math.sin(h / 180 * Math.PI) : 0
  };
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertJchToJab_default = convertJchToJab;

// node_modules/culori/src/jch/definition.js
var definition12 = {
  mode: "jch",
  parse: ["--jzczhz"],
  serialize: "--jzczhz",
  toMode: {
    jab: convertJchToJab_default,
    rgb: (c2) => convertJabToRgb_default(convertJchToJab_default(c2))
  },
  fromMode: {
    rgb: (c2) => convertJabToJch_default(convertRgbToJab_default(c2)),
    jab: convertJabToJch_default
  },
  channels: ["j", "c", "h", "alpha"],
  ranges: {
    j: [0, 0.221],
    c: [0, 0.19],
    h: [0, 360]
  },
  interpolate: {
    h: { use: interpolatorLinear, fixup: fixupHueShorter },
    c: interpolatorLinear,
    j: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  },
  difference: {
    h: differenceHueChroma
  },
  average: {
    h: averageAngle
  }
};
var definition_default12 = definition12;

// node_modules/culori/src/xyz50/constants.js
var k3 = Math.pow(29, 3) / Math.pow(3, 3);
var e3 = Math.pow(6, 3) / Math.pow(29, 3);

// node_modules/culori/src/lab/convertLabToXyz50.js
var fn4 = (v) => Math.pow(v, 3) > e3 ? Math.pow(v, 3) : (116 * v - 16) / k3;
var convertLabToXyz50 = ({ l, a, b, alpha }) => {
  if (l === void 0) l = 0;
  if (a === void 0) a = 0;
  if (b === void 0) b = 0;
  let fy = (l + 16) / 116;
  let fx = a / 500 + fy;
  let fz = fy - b / 200;
  let res = {
    mode: "xyz50",
    x: fn4(fx) * D50.X,
    y: fn4(fy) * D50.Y,
    z: fn4(fz) * D50.Z
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertLabToXyz50_default = convertLabToXyz50;

// node_modules/culori/src/xyz50/convertXyz50ToRgb.js
var convertXyz50ToRgb = ({ x, y, z, alpha }) => {
  if (x === void 0) x = 0;
  if (y === void 0) y = 0;
  if (z === void 0) z = 0;
  let res = convertLrgbToRgb_default({
    r: x * 3.1341359569958707 - y * 1.6173863321612538 - 0.4906619460083532 * z,
    g: x * -0.978795502912089 + y * 1.916254567259524 + 0.03344273116131949 * z,
    b: x * 0.07195537988411677 - y * 0.2289768264158322 + 1.405386058324125 * z
  });
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz50ToRgb_default = convertXyz50ToRgb;

// node_modules/culori/src/lab/convertLabToRgb.js
var convertLabToRgb = (lab2) => convertXyz50ToRgb_default(convertLabToXyz50_default(lab2));
var convertLabToRgb_default = convertLabToRgb;

// node_modules/culori/src/xyz50/convertRgbToXyz50.js
var convertRgbToXyz50 = (rgb3) => {
  let { r: r2, g, b, alpha } = convertRgbToLrgb_default(rgb3);
  let res = {
    mode: "xyz50",
    x: 0.436065742824811 * r2 + 0.3851514688337912 * g + 0.14307845442264197 * b,
    y: 0.22249319175623702 * r2 + 0.7168870538238823 * g + 0.06061979053616537 * b,
    z: 0.013923904500943465 * r2 + 0.09708128566574634 * g + 0.7140993584005155 * b
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertRgbToXyz50_default = convertRgbToXyz50;

// node_modules/culori/src/lab/convertXyz50ToLab.js
var f2 = (value) => value > e3 ? Math.cbrt(value) : (k3 * value + 16) / 116;
var convertXyz50ToLab = ({ x, y, z, alpha }) => {
  if (x === void 0) x = 0;
  if (y === void 0) y = 0;
  if (z === void 0) z = 0;
  let f0 = f2(x / D50.X);
  let f1 = f2(y / D50.Y);
  let f22 = f2(z / D50.Z);
  let res = {
    mode: "lab",
    l: 116 * f1 - 16,
    a: 500 * (f0 - f1),
    b: 200 * (f1 - f22)
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz50ToLab_default = convertXyz50ToLab;

// node_modules/culori/src/lab/convertRgbToLab.js
var convertRgbToLab = (rgb3) => {
  let res = convertXyz50ToLab_default(convertRgbToXyz50_default(rgb3));
  if (rgb3.r === rgb3.b && rgb3.b === rgb3.g) {
    res.a = res.b = 0;
  }
  return res;
};
var convertRgbToLab_default = convertRgbToLab;

// node_modules/culori/src/lab/parseLab.js
function parseLab(color2, parsed) {
  if (!parsed || parsed[0] !== "lab") {
    return void 0;
  }
  const res = { mode: "lab" };
  const [, l, a, b, alpha] = parsed;
  if (l.type === Tok.Hue || a.type === Tok.Hue || b.type === Tok.Hue) {
    return void 0;
  }
  if (l.type !== Tok.None) {
    res.l = Math.min(Math.max(0, l.value), 100);
  }
  if (a.type !== Tok.None) {
    res.a = a.type === Tok.Number ? a.value : a.value * 125 / 100;
  }
  if (b.type !== Tok.None) {
    res.b = b.type === Tok.Number ? b.value : b.value * 125 / 100;
  }
  if (alpha.type !== Tok.None) {
    res.alpha = Math.min(
      1,
      Math.max(
        0,
        alpha.type === Tok.Number ? alpha.value : alpha.value / 100
      )
    );
  }
  return res;
}
var parseLab_default = parseLab;

// node_modules/culori/src/lab/definition.js
var definition13 = {
  mode: "lab",
  toMode: {
    xyz50: convertLabToXyz50_default,
    rgb: convertLabToRgb_default
  },
  fromMode: {
    xyz50: convertXyz50ToLab_default,
    rgb: convertRgbToLab_default
  },
  channels: ["l", "a", "b", "alpha"],
  ranges: {
    l: [0, 100],
    a: [-125, 125],
    b: [-125, 125]
  },
  parse: [parseLab_default],
  serialize: (c2) => `lab(${c2.l !== void 0 ? c2.l : "none"} ${c2.a !== void 0 ? c2.a : "none"} ${c2.b !== void 0 ? c2.b : "none"}${c2.alpha < 1 ? ` / ${c2.alpha}` : ""})`,
  interpolate: {
    l: interpolatorLinear,
    a: interpolatorLinear,
    b: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  }
};
var definition_default13 = definition13;

// node_modules/culori/src/lab65/definition.js
var definition14 = {
  ...definition_default13,
  mode: "lab65",
  parse: ["--lab-d65"],
  serialize: "--lab-d65",
  toMode: {
    xyz65: convertLab65ToXyz65_default,
    rgb: convertLab65ToRgb_default
  },
  fromMode: {
    xyz65: convertXyz65ToLab65_default,
    rgb: convertRgbToLab65_default
  },
  ranges: {
    l: [0, 100],
    a: [-125, 125],
    b: [-125, 125]
  }
};
var definition_default14 = definition14;

// node_modules/culori/src/lch/parseLch.js
function parseLch(color2, parsed) {
  if (!parsed || parsed[0] !== "lch") {
    return void 0;
  }
  const res = { mode: "lch" };
  const [, l, c2, h, alpha] = parsed;
  if (l.type !== Tok.None) {
    if (l.type === Tok.Hue) {
      return void 0;
    }
    res.l = Math.min(Math.max(0, l.value), 100);
  }
  if (c2.type !== Tok.None) {
    res.c = Math.max(
      0,
      c2.type === Tok.Number ? c2.value : c2.value * 150 / 100
    );
  }
  if (h.type !== Tok.None) {
    if (h.type === Tok.Percentage) {
      return void 0;
    }
    res.h = h.value;
  }
  if (alpha.type !== Tok.None) {
    res.alpha = Math.min(
      1,
      Math.max(
        0,
        alpha.type === Tok.Number ? alpha.value : alpha.value / 100
      )
    );
  }
  return res;
}
var parseLch_default = parseLch;

// node_modules/culori/src/lch/definition.js
var definition15 = {
  mode: "lch",
  toMode: {
    lab: convertLchToLab_default,
    rgb: (c2) => convertLabToRgb_default(convertLchToLab_default(c2))
  },
  fromMode: {
    rgb: (c2) => convertLabToLch_default(convertRgbToLab_default(c2)),
    lab: convertLabToLch_default
  },
  channels: ["l", "c", "h", "alpha"],
  ranges: {
    l: [0, 100],
    c: [0, 150],
    h: [0, 360]
  },
  parse: [parseLch_default],
  serialize: (c2) => `lch(${c2.l !== void 0 ? c2.l : "none"} ${c2.c !== void 0 ? c2.c : "none"} ${c2.h !== void 0 ? c2.h : "none"}${c2.alpha < 1 ? ` / ${c2.alpha}` : ""})`,
  interpolate: {
    h: { use: interpolatorLinear, fixup: fixupHueShorter },
    c: interpolatorLinear,
    l: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  },
  difference: {
    h: differenceHueChroma
  },
  average: {
    h: averageAngle
  }
};
var definition_default15 = definition15;

// node_modules/culori/src/lch65/definition.js
var definition16 = {
  ...definition_default15,
  mode: "lch65",
  parse: ["--lch-d65"],
  serialize: "--lch-d65",
  toMode: {
    lab65: (c2) => convertLchToLab_default(c2, "lab65"),
    rgb: (c2) => convertLab65ToRgb_default(convertLchToLab_default(c2, "lab65"))
  },
  fromMode: {
    rgb: (c2) => convertLabToLch_default(convertRgbToLab65_default(c2), "lch65"),
    lab65: (c2) => convertLabToLch_default(c2, "lch65")
  },
  ranges: {
    l: [0, 100],
    c: [0, 150],
    h: [0, 360]
  }
};
var definition_default16 = definition16;

// node_modules/culori/src/lchuv/convertLuvToLchuv.js
var convertLuvToLchuv = ({ l, u, v, alpha }) => {
  if (u === void 0) u = 0;
  if (v === void 0) v = 0;
  let c2 = Math.sqrt(u * u + v * v);
  let res = {
    mode: "lchuv",
    l,
    c: c2
  };
  if (c2) {
    res.h = normalizeHue_default(Math.atan2(v, u) * 180 / Math.PI);
  }
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertLuvToLchuv_default = convertLuvToLchuv;

// node_modules/culori/src/lchuv/convertLchuvToLuv.js
var convertLchuvToLuv = ({ l, c: c2, h, alpha }) => {
  if (h === void 0) h = 0;
  let res = {
    mode: "luv",
    l,
    u: c2 ? c2 * Math.cos(h / 180 * Math.PI) : 0,
    v: c2 ? c2 * Math.sin(h / 180 * Math.PI) : 0
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertLchuvToLuv_default = convertLchuvToLuv;

// node_modules/culori/src/luv/convertXyz50ToLuv.js
var u_fn = (x, y, z) => 4 * x / (x + 15 * y + 3 * z);
var v_fn = (x, y, z) => 9 * y / (x + 15 * y + 3 * z);
var un = u_fn(D50.X, D50.Y, D50.Z);
var vn = v_fn(D50.X, D50.Y, D50.Z);
var l_fn = (value) => value <= e3 ? k3 * value : 116 * Math.cbrt(value) - 16;
var convertXyz50ToLuv = ({ x, y, z, alpha }) => {
  if (x === void 0) x = 0;
  if (y === void 0) y = 0;
  if (z === void 0) z = 0;
  let l = l_fn(y / D50.Y);
  let u = u_fn(x, y, z);
  let v = v_fn(x, y, z);
  if (!isFinite(u) || !isFinite(v)) {
    l = u = v = 0;
  } else {
    u = 13 * l * (u - un);
    v = 13 * l * (v - vn);
  }
  let res = {
    mode: "luv",
    l,
    u,
    v
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz50ToLuv_default = convertXyz50ToLuv;

// node_modules/culori/src/luv/convertLuvToXyz50.js
var u_fn2 = (x, y, z) => 4 * x / (x + 15 * y + 3 * z);
var v_fn2 = (x, y, z) => 9 * y / (x + 15 * y + 3 * z);
var un2 = u_fn2(D50.X, D50.Y, D50.Z);
var vn2 = v_fn2(D50.X, D50.Y, D50.Z);
var convertLuvToXyz50 = ({ l, u, v, alpha }) => {
  if (l === void 0) l = 0;
  if (l === 0) {
    return { mode: "xyz50", x: 0, y: 0, z: 0 };
  }
  if (u === void 0) u = 0;
  if (v === void 0) v = 0;
  let up = u / (13 * l) + un2;
  let vp = v / (13 * l) + vn2;
  let y = D50.Y * (l <= 8 ? l / k3 : Math.pow((l + 16) / 116, 3));
  let x = y * (9 * up) / (4 * vp);
  let z = y * (12 - 3 * up - 20 * vp) / (4 * vp);
  let res = { mode: "xyz50", x, y, z };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertLuvToXyz50_default = convertLuvToXyz50;

// node_modules/culori/src/lchuv/definition.js
var convertRgbToLchuv = (rgb3) => convertLuvToLchuv_default(convertXyz50ToLuv_default(convertRgbToXyz50_default(rgb3)));
var convertLchuvToRgb = (lchuv2) => convertXyz50ToRgb_default(convertLuvToXyz50_default(convertLchuvToLuv_default(lchuv2)));
var definition17 = {
  mode: "lchuv",
  toMode: {
    luv: convertLchuvToLuv_default,
    rgb: convertLchuvToRgb
  },
  fromMode: {
    rgb: convertRgbToLchuv,
    luv: convertLuvToLchuv_default
  },
  channels: ["l", "c", "h", "alpha"],
  parse: ["--lchuv"],
  serialize: "--lchuv",
  ranges: {
    l: [0, 100],
    c: [0, 176.956],
    h: [0, 360]
  },
  interpolate: {
    h: { use: interpolatorLinear, fixup: fixupHueShorter },
    c: interpolatorLinear,
    l: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  },
  difference: {
    h: differenceHueChroma
  },
  average: {
    h: averageAngle
  }
};
var definition_default17 = definition17;

// node_modules/culori/src/lrgb/definition.js
var definition18 = {
  ...definition_default,
  mode: "lrgb",
  toMode: {
    rgb: convertLrgbToRgb_default
  },
  fromMode: {
    rgb: convertRgbToLrgb_default
  },
  parse: ["srgb-linear"],
  serialize: "srgb-linear"
};
var definition_default18 = definition18;

// node_modules/culori/src/luv/definition.js
var definition19 = {
  mode: "luv",
  toMode: {
    xyz50: convertLuvToXyz50_default,
    rgb: (luv2) => convertXyz50ToRgb_default(convertLuvToXyz50_default(luv2))
  },
  fromMode: {
    xyz50: convertXyz50ToLuv_default,
    rgb: (rgb3) => convertXyz50ToLuv_default(convertRgbToXyz50_default(rgb3))
  },
  channels: ["l", "u", "v", "alpha"],
  parse: ["--luv"],
  serialize: "--luv",
  ranges: {
    l: [0, 100],
    u: [-84.936, 175.042],
    v: [-125.882, 87.243]
  },
  interpolate: {
    l: interpolatorLinear,
    u: interpolatorLinear,
    v: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  }
};
var definition_default19 = definition19;

// node_modules/culori/src/oklab/convertLrgbToOklab.js
var convertLrgbToOklab = ({ r: r2, g, b, alpha }) => {
  if (r2 === void 0) r2 = 0;
  if (g === void 0) g = 0;
  if (b === void 0) b = 0;
  let L = Math.cbrt(
    0.412221469470763 * r2 + 0.5363325372617348 * g + 0.0514459932675022 * b
  );
  let M3 = Math.cbrt(
    0.2119034958178252 * r2 + 0.6806995506452344 * g + 0.1073969535369406 * b
  );
  let S = Math.cbrt(
    0.0883024591900564 * r2 + 0.2817188391361215 * g + 0.6299787016738222 * b
  );
  let res = {
    mode: "oklab",
    l: 0.210454268309314 * L + 0.7936177747023054 * M3 - 0.0040720430116193 * S,
    a: 1.9779985324311684 * L - 2.42859224204858 * M3 + 0.450593709617411 * S,
    b: 0.0259040424655478 * L + 0.7827717124575296 * M3 - 0.8086757549230774 * S
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertLrgbToOklab_default = convertLrgbToOklab;

// node_modules/culori/src/oklab/convertRgbToOklab.js
var convertRgbToOklab = (rgb3) => {
  let res = convertLrgbToOklab_default(convertRgbToLrgb_default(rgb3));
  if (rgb3.r === rgb3.b && rgb3.b === rgb3.g) {
    res.a = res.b = 0;
  }
  return res;
};
var convertRgbToOklab_default = convertRgbToOklab;

// node_modules/culori/src/oklab/convertOklabToLrgb.js
var convertOklabToLrgb = ({ l, a, b, alpha }) => {
  if (l === void 0) l = 0;
  if (a === void 0) a = 0;
  if (b === void 0) b = 0;
  let L = Math.pow(l + 0.3963377773761749 * a + 0.2158037573099136 * b, 3);
  let M3 = Math.pow(l - 0.1055613458156586 * a - 0.0638541728258133 * b, 3);
  let S = Math.pow(l - 0.0894841775298119 * a - 1.2914855480194092 * b, 3);
  let res = {
    mode: "lrgb",
    r: 4.076741636075957 * L - 3.3077115392580616 * M3 + 0.2309699031821044 * S,
    g: -1.2684379732850317 * L + 2.6097573492876887 * M3 - 0.3413193760026573 * S,
    b: -0.0041960761386756 * L - 0.7034186179359362 * M3 + 1.7076146940746117 * S
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertOklabToLrgb_default = convertOklabToLrgb;

// node_modules/culori/src/oklab/convertOklabToRgb.js
var convertOklabToRgb = (c2) => convertLrgbToRgb_default(convertOklabToLrgb_default(c2));
var convertOklabToRgb_default = convertOklabToRgb;

// node_modules/culori/src/okhsl/helpers.js
function toe(x) {
  const k_1 = 0.206;
  const k_2 = 0.03;
  const k_3 = (1 + k_1) / (1 + k_2);
  return 0.5 * (k_3 * x - k_1 + Math.sqrt((k_3 * x - k_1) * (k_3 * x - k_1) + 4 * k_2 * k_3 * x));
}
function toe_inv(x) {
  const k_1 = 0.206;
  const k_2 = 0.03;
  const k_3 = (1 + k_1) / (1 + k_2);
  return (x * x + k_1 * x) / (k_3 * (x + k_2));
}
function compute_max_saturation(a, b) {
  let k0, k1, k22, k32, k4, wl, wm, ws;
  if (-1.88170328 * a - 0.80936493 * b > 1) {
    k0 = 1.19086277;
    k1 = 1.76576728;
    k22 = 0.59662641;
    k32 = 0.75515197;
    k4 = 0.56771245;
    wl = 4.0767416621;
    wm = -3.3077115913;
    ws = 0.2309699292;
  } else if (1.81444104 * a - 1.19445276 * b > 1) {
    k0 = 0.73956515;
    k1 = -0.45954404;
    k22 = 0.08285427;
    k32 = 0.1254107;
    k4 = 0.14503204;
    wl = -1.2684380046;
    wm = 2.6097574011;
    ws = -0.3413193965;
  } else {
    k0 = 1.35733652;
    k1 = -915799e-8;
    k22 = -1.1513021;
    k32 = -0.50559606;
    k4 = 692167e-8;
    wl = -0.0041960863;
    wm = -0.7034186147;
    ws = 1.707614701;
  }
  let S = k0 + k1 * a + k22 * b + k32 * a * a + k4 * a * b;
  let k_l = 0.3963377774 * a + 0.2158037573 * b;
  let k_m = -0.1055613458 * a - 0.0638541728 * b;
  let k_s = -0.0894841775 * a - 1.291485548 * b;
  {
    let l_ = 1 + S * k_l;
    let m_ = 1 + S * k_m;
    let s_ = 1 + S * k_s;
    let l = l_ * l_ * l_;
    let m = m_ * m_ * m_;
    let s = s_ * s_ * s_;
    let l_dS = 3 * k_l * l_ * l_;
    let m_dS = 3 * k_m * m_ * m_;
    let s_dS = 3 * k_s * s_ * s_;
    let l_dS2 = 6 * k_l * k_l * l_;
    let m_dS2 = 6 * k_m * k_m * m_;
    let s_dS2 = 6 * k_s * k_s * s_;
    let f3 = wl * l + wm * m + ws * s;
    let f1 = wl * l_dS + wm * m_dS + ws * s_dS;
    let f22 = wl * l_dS2 + wm * m_dS2 + ws * s_dS2;
    S = S - f3 * f1 / (f1 * f1 - 0.5 * f3 * f22);
  }
  return S;
}
function find_cusp(a, b) {
  let S_cusp = compute_max_saturation(a, b);
  let rgb3 = convertOklabToLrgb_default({ l: 1, a: S_cusp * a, b: S_cusp * b });
  let L_cusp = Math.cbrt(1 / Math.max(rgb3.r, rgb3.g, rgb3.b));
  let C_cusp = L_cusp * S_cusp;
  return [L_cusp, C_cusp];
}
function find_gamut_intersection(a, b, L1, C12, L0, cusp = null) {
  if (!cusp) {
    cusp = find_cusp(a, b);
  }
  let t;
  if ((L1 - L0) * cusp[1] - (cusp[0] - L0) * C12 <= 0) {
    t = cusp[1] * L0 / (C12 * cusp[0] + cusp[1] * (L0 - L1));
  } else {
    t = cusp[1] * (L0 - 1) / (C12 * (cusp[0] - 1) + cusp[1] * (L0 - L1));
    {
      let dL = L1 - L0;
      let dC = C12;
      let k_l = 0.3963377774 * a + 0.2158037573 * b;
      let k_m = -0.1055613458 * a - 0.0638541728 * b;
      let k_s = -0.0894841775 * a - 1.291485548 * b;
      let l_dt = dL + dC * k_l;
      let m_dt = dL + dC * k_m;
      let s_dt = dL + dC * k_s;
      {
        let L = L0 * (1 - t) + t * L1;
        let C = t * C12;
        let l_ = L + C * k_l;
        let m_ = L + C * k_m;
        let s_ = L + C * k_s;
        let l = l_ * l_ * l_;
        let m = m_ * m_ * m_;
        let s = s_ * s_ * s_;
        let ldt = 3 * l_dt * l_ * l_;
        let mdt = 3 * m_dt * m_ * m_;
        let sdt = 3 * s_dt * s_ * s_;
        let ldt2 = 6 * l_dt * l_dt * l_;
        let mdt2 = 6 * m_dt * m_dt * m_;
        let sdt2 = 6 * s_dt * s_dt * s_;
        let r2 = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s - 1;
        let r1 = 4.0767416621 * ldt - 3.3077115913 * mdt + 0.2309699292 * sdt;
        let r22 = 4.0767416621 * ldt2 - 3.3077115913 * mdt2 + 0.2309699292 * sdt2;
        let u_r = r1 / (r1 * r1 - 0.5 * r2 * r22);
        let t_r = -r2 * u_r;
        let g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s - 1;
        let g1 = -1.2684380046 * ldt + 2.6097574011 * mdt - 0.3413193965 * sdt;
        let g2 = -1.2684380046 * ldt2 + 2.6097574011 * mdt2 - 0.3413193965 * sdt2;
        let u_g = g1 / (g1 * g1 - 0.5 * g * g2);
        let t_g = -g * u_g;
        let b2 = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s - 1;
        let b1 = -0.0041960863 * ldt - 0.7034186147 * mdt + 1.707614701 * sdt;
        let b22 = -0.0041960863 * ldt2 - 0.7034186147 * mdt2 + 1.707614701 * sdt2;
        let u_b = b1 / (b1 * b1 - 0.5 * b2 * b22);
        let t_b = -b2 * u_b;
        t_r = u_r >= 0 ? t_r : 1e6;
        t_g = u_g >= 0 ? t_g : 1e6;
        t_b = u_b >= 0 ? t_b : 1e6;
        t += Math.min(t_r, Math.min(t_g, t_b));
      }
    }
  }
  return t;
}
function get_ST_max(a_, b_, cusp = null) {
  if (!cusp) {
    cusp = find_cusp(a_, b_);
  }
  let L = cusp[0];
  let C = cusp[1];
  return [C / L, C / (1 - L)];
}
function get_Cs(L, a_, b_) {
  let cusp = find_cusp(a_, b_);
  let C_max = find_gamut_intersection(a_, b_, L, 1, L, cusp);
  let ST_max = get_ST_max(a_, b_, cusp);
  let S_mid = 0.11516993 + 1 / (7.4477897 + 4.1590124 * b_ + a_ * (-2.19557347 + 1.75198401 * b_ + a_ * (-2.13704948 - 10.02301043 * b_ + a_ * (-4.24894561 + 5.38770819 * b_ + 4.69891013 * a_))));
  let T_mid = 0.11239642 + 1 / (1.6132032 - 0.68124379 * b_ + a_ * (0.40370612 + 0.90148123 * b_ + a_ * (-0.27087943 + 0.6122399 * b_ + a_ * (299215e-8 - 0.45399568 * b_ - 0.14661872 * a_))));
  let k4 = C_max / Math.min(L * ST_max[0], (1 - L) * ST_max[1]);
  let C_a = L * S_mid;
  let C_b = (1 - L) * T_mid;
  let C_mid = 0.9 * k4 * Math.sqrt(
    Math.sqrt(
      1 / (1 / (C_a * C_a * C_a * C_a) + 1 / (C_b * C_b * C_b * C_b))
    )
  );
  C_a = L * 0.4;
  C_b = (1 - L) * 0.8;
  let C_0 = Math.sqrt(1 / (1 / (C_a * C_a) + 1 / (C_b * C_b)));
  return [C_0, C_mid, C_max];
}

// node_modules/culori/src/okhsl/convertOklabToOkhsl.js
function convertOklabToOkhsl(lab2) {
  const l = lab2.l !== void 0 ? lab2.l : 0;
  const a = lab2.a !== void 0 ? lab2.a : 0;
  const b = lab2.b !== void 0 ? lab2.b : 0;
  const ret = { mode: "okhsl", l: toe(l) };
  if (lab2.alpha !== void 0) {
    ret.alpha = lab2.alpha;
  }
  let c2 = Math.sqrt(a * a + b * b);
  if (!c2) {
    ret.s = 0;
    return ret;
  }
  let [C_0, C_mid, C_max] = get_Cs(l, a / c2, b / c2);
  let s;
  if (c2 < C_mid) {
    let k_0 = 0;
    let k_1 = 0.8 * C_0;
    let k_2 = 1 - k_1 / C_mid;
    let t = (c2 - k_0) / (k_1 + k_2 * (c2 - k_0));
    s = t * 0.8;
  } else {
    let k_0 = C_mid;
    let k_1 = 0.2 * C_mid * C_mid * 1.25 * 1.25 / C_0;
    let k_2 = 1 - k_1 / (C_max - C_mid);
    let t = (c2 - k_0) / (k_1 + k_2 * (c2 - k_0));
    s = 0.8 + 0.2 * t;
  }
  if (s) {
    ret.s = s;
    ret.h = normalizeHue_default(Math.atan2(b, a) * 180 / Math.PI);
  }
  return ret;
}

// node_modules/culori/src/okhsl/convertOkhslToOklab.js
function convertOkhslToOklab(hsl3) {
  let h = hsl3.h !== void 0 ? hsl3.h : 0;
  let s = hsl3.s !== void 0 ? hsl3.s : 0;
  let l = hsl3.l !== void 0 ? hsl3.l : 0;
  const ret = { mode: "oklab", l: toe_inv(l) };
  if (hsl3.alpha !== void 0) {
    ret.alpha = hsl3.alpha;
  }
  if (!s || l === 1) {
    ret.a = ret.b = 0;
    return ret;
  }
  let a_ = Math.cos(h / 180 * Math.PI);
  let b_ = Math.sin(h / 180 * Math.PI);
  let [C_0, C_mid, C_max] = get_Cs(ret.l, a_, b_);
  let t, k_0, k_1, k_2;
  if (s < 0.8) {
    t = 1.25 * s;
    k_0 = 0;
    k_1 = 0.8 * C_0;
    k_2 = 1 - k_1 / C_mid;
  } else {
    t = 5 * (s - 0.8);
    k_0 = C_mid;
    k_1 = 0.2 * C_mid * C_mid * 1.25 * 1.25 / C_0;
    k_2 = 1 - k_1 / (C_max - C_mid);
  }
  let C = k_0 + t * k_1 / (1 - k_2 * t);
  ret.a = C * a_;
  ret.b = C * b_;
  return ret;
}

// node_modules/culori/src/okhsl/modeOkhsl.js
var modeOkhsl = {
  ...definition_default7,
  mode: "okhsl",
  channels: ["h", "s", "l", "alpha"],
  parse: ["--okhsl"],
  serialize: "--okhsl",
  fromMode: {
    oklab: convertOklabToOkhsl,
    rgb: (c2) => convertOklabToOkhsl(convertRgbToOklab_default(c2))
  },
  toMode: {
    oklab: convertOkhslToOklab,
    rgb: (c2) => convertOklabToRgb_default(convertOkhslToOklab(c2))
  }
};
var modeOkhsl_default = modeOkhsl;

// node_modules/culori/src/okhsv/convertOklabToOkhsv.js
function convertOklabToOkhsv(lab2) {
  let l = lab2.l !== void 0 ? lab2.l : 0;
  let a = lab2.a !== void 0 ? lab2.a : 0;
  let b = lab2.b !== void 0 ? lab2.b : 0;
  let c2 = Math.sqrt(a * a + b * b);
  let a_ = c2 ? a / c2 : 1;
  let b_ = c2 ? b / c2 : 1;
  let [S_max, T] = get_ST_max(a_, b_);
  let S_0 = 0.5;
  let k4 = 1 - S_0 / S_max;
  let t = T / (c2 + l * T);
  let L_v = t * l;
  let C_v = t * c2;
  let L_vt = toe_inv(L_v);
  let C_vt = C_v * L_vt / L_v;
  let rgb_scale = convertOklabToLrgb_default({ l: L_vt, a: a_ * C_vt, b: b_ * C_vt });
  let scale_L = Math.cbrt(
    1 / Math.max(rgb_scale.r, rgb_scale.g, rgb_scale.b, 0)
  );
  l = l / scale_L;
  c2 = c2 / scale_L * toe(l) / l;
  l = toe(l);
  const ret = {
    mode: "okhsv",
    s: c2 ? (S_0 + T) * C_v / (T * S_0 + T * k4 * C_v) : 0,
    v: l ? l / L_v : 0
  };
  if (ret.s) {
    ret.h = normalizeHue_default(Math.atan2(b, a) * 180 / Math.PI);
  }
  if (lab2.alpha !== void 0) {
    ret.alpha = lab2.alpha;
  }
  return ret;
}

// node_modules/culori/src/okhsv/convertOkhsvToOklab.js
function convertOkhsvToOklab(hsv2) {
  const ret = { mode: "oklab" };
  if (hsv2.alpha !== void 0) {
    ret.alpha = hsv2.alpha;
  }
  const h = hsv2.h !== void 0 ? hsv2.h : 0;
  const s = hsv2.s !== void 0 ? hsv2.s : 0;
  const v = hsv2.v !== void 0 ? hsv2.v : 0;
  const a_ = Math.cos(h / 180 * Math.PI);
  const b_ = Math.sin(h / 180 * Math.PI);
  const [S_max, T] = get_ST_max(a_, b_);
  const S_0 = 0.5;
  const k4 = 1 - S_0 / S_max;
  const L_v = 1 - s * S_0 / (S_0 + T - T * k4 * s);
  const C_v = s * T * S_0 / (S_0 + T - T * k4 * s);
  const L_vt = toe_inv(L_v);
  const C_vt = C_v * L_vt / L_v;
  const rgb_scale = convertOklabToLrgb_default({
    l: L_vt,
    a: a_ * C_vt,
    b: b_ * C_vt
  });
  const scale_L = Math.cbrt(
    1 / Math.max(rgb_scale.r, rgb_scale.g, rgb_scale.b, 0)
  );
  const L_new = toe_inv(v * L_v);
  const C = C_v * L_new / L_v;
  ret.l = L_new * scale_L;
  ret.a = C * a_ * scale_L;
  ret.b = C * b_ * scale_L;
  return ret;
}

// node_modules/culori/src/okhsv/modeOkhsv.js
var modeOkhsv = {
  ...definition_default8,
  mode: "okhsv",
  channels: ["h", "s", "v", "alpha"],
  parse: ["--okhsv"],
  serialize: "--okhsv",
  fromMode: {
    oklab: convertOklabToOkhsv,
    rgb: (c2) => convertOklabToOkhsv(convertRgbToOklab_default(c2))
  },
  toMode: {
    oklab: convertOkhsvToOklab,
    rgb: (c2) => convertOklabToRgb_default(convertOkhsvToOklab(c2))
  }
};
var modeOkhsv_default = modeOkhsv;

// node_modules/culori/src/oklab/parseOklab.js
function parseOklab(color2, parsed) {
  if (!parsed || parsed[0] !== "oklab") {
    return void 0;
  }
  const res = { mode: "oklab" };
  const [, l, a, b, alpha] = parsed;
  if (l.type === Tok.Hue || a.type === Tok.Hue || b.type === Tok.Hue) {
    return void 0;
  }
  if (l.type !== Tok.None) {
    res.l = Math.min(
      Math.max(0, l.type === Tok.Number ? l.value : l.value / 100),
      1
    );
  }
  if (a.type !== Tok.None) {
    res.a = a.type === Tok.Number ? a.value : a.value * 0.4 / 100;
  }
  if (b.type !== Tok.None) {
    res.b = b.type === Tok.Number ? b.value : b.value * 0.4 / 100;
  }
  if (alpha.type !== Tok.None) {
    res.alpha = Math.min(
      1,
      Math.max(
        0,
        alpha.type === Tok.Number ? alpha.value : alpha.value / 100
      )
    );
  }
  return res;
}
var parseOklab_default = parseOklab;

// node_modules/culori/src/oklab/definition.js
var definition20 = {
  ...definition_default13,
  mode: "oklab",
  toMode: {
    lrgb: convertOklabToLrgb_default,
    rgb: convertOklabToRgb_default
  },
  fromMode: {
    lrgb: convertLrgbToOklab_default,
    rgb: convertRgbToOklab_default
  },
  ranges: {
    l: [0, 1],
    a: [-0.4, 0.4],
    b: [-0.4, 0.4]
  },
  parse: [parseOklab_default],
  serialize: (c2) => `oklab(${c2.l !== void 0 ? c2.l : "none"} ${c2.a !== void 0 ? c2.a : "none"} ${c2.b !== void 0 ? c2.b : "none"}${c2.alpha < 1 ? ` / ${c2.alpha}` : ""})`
};
var definition_default20 = definition20;

// node_modules/culori/src/oklch/parseOklch.js
function parseOklch(color2, parsed) {
  if (!parsed || parsed[0] !== "oklch") {
    return void 0;
  }
  const res = { mode: "oklch" };
  const [, l, c2, h, alpha] = parsed;
  if (l.type !== Tok.None) {
    if (l.type === Tok.Hue) {
      return void 0;
    }
    res.l = Math.min(
      Math.max(0, l.type === Tok.Number ? l.value : l.value / 100),
      1
    );
  }
  if (c2.type !== Tok.None) {
    res.c = Math.max(
      0,
      c2.type === Tok.Number ? c2.value : c2.value * 0.4 / 100
    );
  }
  if (h.type !== Tok.None) {
    if (h.type === Tok.Percentage) {
      return void 0;
    }
    res.h = h.value;
  }
  if (alpha.type !== Tok.None) {
    res.alpha = Math.min(
      1,
      Math.max(
        0,
        alpha.type === Tok.Number ? alpha.value : alpha.value / 100
      )
    );
  }
  return res;
}
var parseOklch_default = parseOklch;

// node_modules/culori/src/oklch/definition.js
var definition21 = {
  ...definition_default15,
  mode: "oklch",
  toMode: {
    oklab: (c2) => convertLchToLab_default(c2, "oklab"),
    rgb: (c2) => convertOklabToRgb_default(convertLchToLab_default(c2, "oklab"))
  },
  fromMode: {
    rgb: (c2) => convertLabToLch_default(convertRgbToOklab_default(c2), "oklch"),
    oklab: (c2) => convertLabToLch_default(c2, "oklch")
  },
  parse: [parseOklch_default],
  serialize: (c2) => `oklch(${c2.l !== void 0 ? c2.l : "none"} ${c2.c !== void 0 ? c2.c : "none"} ${c2.h !== void 0 ? c2.h : "none"}${c2.alpha < 1 ? ` / ${c2.alpha}` : ""})`,
  ranges: {
    l: [0, 1],
    c: [0, 0.4],
    h: [0, 360]
  }
};
var definition_default21 = definition21;

// node_modules/culori/src/p3/convertP3ToXyz65.js
var convertP3ToXyz65 = (rgb3) => {
  let { r: r2, g, b, alpha } = convertRgbToLrgb_default(rgb3);
  let res = {
    mode: "xyz65",
    x: 0.486570948648216 * r2 + 0.265667693169093 * g + 0.1982172852343625 * b,
    y: 0.2289745640697487 * r2 + 0.6917385218365062 * g + 0.079286914093745 * b,
    z: 0 * r2 + 0.0451133818589026 * g + 1.043944368900976 * b
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertP3ToXyz65_default = convertP3ToXyz65;

// node_modules/culori/src/p3/convertXyz65ToP3.js
var convertXyz65ToP3 = ({ x, y, z, alpha }) => {
  if (x === void 0) x = 0;
  if (y === void 0) y = 0;
  if (z === void 0) z = 0;
  let res = convertLrgbToRgb_default(
    {
      r: x * 2.4934969119414263 - y * 0.9313836179191242 - 0.402710784450717 * z,
      g: x * -0.8294889695615749 + y * 1.7626640603183465 + 0.0236246858419436 * z,
      b: x * 0.0358458302437845 - y * 0.0761723892680418 + 0.9568845240076871 * z
    },
    "p3"
  );
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz65ToP3_default = convertXyz65ToP3;

// node_modules/culori/src/p3/definition.js
var definition22 = {
  ...definition_default,
  mode: "p3",
  parse: ["display-p3"],
  serialize: "display-p3",
  fromMode: {
    rgb: (color2) => convertXyz65ToP3_default(convertRgbToXyz65_default(color2)),
    xyz65: convertXyz65ToP3_default
  },
  toMode: {
    rgb: (color2) => convertXyz65ToRgb_default(convertP3ToXyz65_default(color2)),
    xyz65: convertP3ToXyz65_default
  }
};
var definition_default22 = definition22;

// node_modules/culori/src/prophoto/convertXyz50ToProphoto.js
var gamma2 = (v) => {
  let abs2 = Math.abs(v);
  if (abs2 >= 1 / 512) {
    return Math.sign(v) * Math.pow(abs2, 1 / 1.8);
  }
  return 16 * v;
};
var convertXyz50ToProphoto = ({ x, y, z, alpha }) => {
  if (x === void 0) x = 0;
  if (y === void 0) y = 0;
  if (z === void 0) z = 0;
  let res = {
    mode: "prophoto",
    r: gamma2(
      x * 1.3457868816471585 - y * 0.2555720873797946 - 0.0511018649755453 * z
    ),
    g: gamma2(
      x * -0.5446307051249019 + y * 1.5082477428451466 + 0.0205274474364214 * z
    ),
    b: gamma2(x * 0 + y * 0 + 1.2119675456389452 * z)
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz50ToProphoto_default = convertXyz50ToProphoto;

// node_modules/culori/src/prophoto/convertProphotoToXyz50.js
var linearize2 = (v = 0) => {
  let abs2 = Math.abs(v);
  if (abs2 >= 16 / 512) {
    return Math.sign(v) * Math.pow(abs2, 1.8);
  }
  return v / 16;
};
var convertProphotoToXyz50 = (prophoto2) => {
  let r2 = linearize2(prophoto2.r);
  let g = linearize2(prophoto2.g);
  let b = linearize2(prophoto2.b);
  let res = {
    mode: "xyz50",
    x: 0.7977666449006423 * r2 + 0.1351812974005331 * g + 0.0313477341283922 * b,
    y: 0.2880748288194013 * r2 + 0.7118352342418731 * g + 899369387256e-16 * b,
    z: 0 * r2 + 0 * g + 0.8251046025104602 * b
  };
  if (prophoto2.alpha !== void 0) {
    res.alpha = prophoto2.alpha;
  }
  return res;
};
var convertProphotoToXyz50_default = convertProphotoToXyz50;

// node_modules/culori/src/prophoto/definition.js
var definition23 = {
  ...definition_default,
  mode: "prophoto",
  parse: ["prophoto-rgb"],
  serialize: "prophoto-rgb",
  fromMode: {
    xyz50: convertXyz50ToProphoto_default,
    rgb: (color2) => convertXyz50ToProphoto_default(convertRgbToXyz50_default(color2))
  },
  toMode: {
    xyz50: convertProphotoToXyz50_default,
    rgb: (color2) => convertXyz50ToRgb_default(convertProphotoToXyz50_default(color2))
  }
};
var definition_default23 = definition23;

// node_modules/culori/src/rec2020/convertXyz65ToRec2020.js
var \u03B1 = 1.09929682680944;
var \u03B2 = 0.018053968510807;
var gamma3 = (v) => {
  const abs2 = Math.abs(v);
  if (abs2 > \u03B2) {
    return (Math.sign(v) || 1) * (\u03B1 * Math.pow(abs2, 0.45) - (\u03B1 - 1));
  }
  return 4.5 * v;
};
var convertXyz65ToRec2020 = ({ x, y, z, alpha }) => {
  if (x === void 0) x = 0;
  if (y === void 0) y = 0;
  if (z === void 0) z = 0;
  let res = {
    mode: "rec2020",
    r: gamma3(
      x * 1.7166511879712683 - y * 0.3556707837763925 - 0.2533662813736599 * z
    ),
    g: gamma3(
      x * -0.6666843518324893 + y * 1.6164812366349395 + 0.0157685458139111 * z
    ),
    b: gamma3(
      x * 0.0176398574453108 - y * 0.0427706132578085 + 0.9421031212354739 * z
    )
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz65ToRec2020_default = convertXyz65ToRec2020;

// node_modules/culori/src/rec2020/convertRec2020ToXyz65.js
var \u03B12 = 1.09929682680944;
var \u03B22 = 0.018053968510807;
var linearize3 = (v = 0) => {
  let abs2 = Math.abs(v);
  if (abs2 < \u03B22 * 4.5) {
    return v / 4.5;
  }
  return (Math.sign(v) || 1) * Math.pow((abs2 + \u03B12 - 1) / \u03B12, 1 / 0.45);
};
var convertRec2020ToXyz65 = (rec20202) => {
  let r2 = linearize3(rec20202.r);
  let g = linearize3(rec20202.g);
  let b = linearize3(rec20202.b);
  let res = {
    mode: "xyz65",
    x: 0.6369580483012911 * r2 + 0.1446169035862083 * g + 0.1688809751641721 * b,
    y: 0.262700212011267 * r2 + 0.6779980715188708 * g + 0.059301716469862 * b,
    z: 0 * r2 + 0.0280726930490874 * g + 1.0609850577107909 * b
  };
  if (rec20202.alpha !== void 0) {
    res.alpha = rec20202.alpha;
  }
  return res;
};
var convertRec2020ToXyz65_default = convertRec2020ToXyz65;

// node_modules/culori/src/rec2020/definition.js
var definition24 = {
  ...definition_default,
  mode: "rec2020",
  fromMode: {
    xyz65: convertXyz65ToRec2020_default,
    rgb: (color2) => convertXyz65ToRec2020_default(convertRgbToXyz65_default(color2))
  },
  toMode: {
    xyz65: convertRec2020ToXyz65_default,
    rgb: (color2) => convertXyz65ToRgb_default(convertRec2020ToXyz65_default(color2))
  },
  parse: ["rec2020"],
  serialize: "rec2020"
};
var definition_default24 = definition24;

// node_modules/culori/src/xyb/constants.js
var bias = 0.0037930732552754493;
var bias_cbrt = Math.cbrt(bias);

// node_modules/culori/src/xyb/convertRgbToXyb.js
var transfer = (v) => Math.cbrt(v) - bias_cbrt;
var convertRgbToXyb = (color2) => {
  const { r: r2, g, b, alpha } = convertRgbToLrgb_default(color2);
  const l = transfer(0.3 * r2 + 0.622 * g + 0.078 * b + bias);
  const m = transfer(0.23 * r2 + 0.692 * g + 0.078 * b + bias);
  const s = transfer(
    0.2434226892454782 * r2 + 0.2047674442449682 * g + 0.5518098665095535 * b + bias
  );
  const res = {
    mode: "xyb",
    x: (l - m) / 2,
    y: (l + m) / 2,
    /* Apply default chroma from luma (subtract Y from B) */
    b: s - (l + m) / 2
  };
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertRgbToXyb_default = convertRgbToXyb;

// node_modules/culori/src/xyb/convertXybToRgb.js
var transfer2 = (v) => Math.pow(v + bias_cbrt, 3);
var convertXybToRgb = ({ x, y, b, alpha }) => {
  if (x === void 0) x = 0;
  if (y === void 0) y = 0;
  if (b === void 0) b = 0;
  const l = transfer2(x + y) - bias;
  const m = transfer2(y - x) - bias;
  const s = transfer2(b + y) - bias;
  const res = convertLrgbToRgb_default({
    r: 11.031566904639861 * l - 9.866943908131562 * m - 0.16462299650829934 * s,
    g: -3.2541473810744237 * l + 4.418770377582723 * m - 0.16462299650829934 * s,
    b: -3.6588512867136815 * l + 2.7129230459360922 * m + 1.9459282407775895 * s
  });
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertXybToRgb_default = convertXybToRgb;

// node_modules/culori/src/xyb/definition.js
var definition25 = {
  mode: "xyb",
  channels: ["x", "y", "b", "alpha"],
  parse: ["--xyb"],
  serialize: "--xyb",
  toMode: {
    rgb: convertXybToRgb_default
  },
  fromMode: {
    rgb: convertRgbToXyb_default
  },
  ranges: {
    x: [-0.0154, 0.0281],
    y: [0, 0.8453],
    b: [-0.2778, 0.388]
  },
  interpolate: {
    x: interpolatorLinear,
    y: interpolatorLinear,
    b: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  }
};
var definition_default25 = definition25;

// node_modules/culori/src/xyz50/definition.js
var definition26 = {
  mode: "xyz50",
  parse: ["xyz-d50"],
  serialize: "xyz-d50",
  toMode: {
    rgb: convertXyz50ToRgb_default,
    lab: convertXyz50ToLab_default
  },
  fromMode: {
    rgb: convertRgbToXyz50_default,
    lab: convertLabToXyz50_default
  },
  channels: ["x", "y", "z", "alpha"],
  ranges: {
    x: [0, 0.964],
    y: [0, 0.999],
    z: [0, 0.825]
  },
  interpolate: {
    x: interpolatorLinear,
    y: interpolatorLinear,
    z: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  }
};
var definition_default26 = definition26;

// node_modules/culori/src/xyz65/convertXyz65ToXyz50.js
var convertXyz65ToXyz50 = (xyz652) => {
  let { x, y, z, alpha } = xyz652;
  if (x === void 0) x = 0;
  if (y === void 0) y = 0;
  if (z === void 0) z = 0;
  let res = {
    mode: "xyz50",
    x: 1.0479298208405488 * x + 0.0229467933410191 * y - 0.0501922295431356 * z,
    y: 0.0296278156881593 * x + 0.990434484573249 * y - 0.0170738250293851 * z,
    z: -0.0092430581525912 * x + 0.0150551448965779 * y + 0.7518742899580008 * z
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz65ToXyz50_default = convertXyz65ToXyz50;

// node_modules/culori/src/xyz65/convertXyz50ToXyz65.js
var convertXyz50ToXyz65 = (xyz502) => {
  let { x, y, z, alpha } = xyz502;
  if (x === void 0) x = 0;
  if (y === void 0) y = 0;
  if (z === void 0) z = 0;
  let res = {
    mode: "xyz65",
    x: 0.9554734527042182 * x - 0.0230985368742614 * y + 0.0632593086610217 * z,
    y: -0.0283697069632081 * x + 1.0099954580058226 * y + 0.021041398966943 * z,
    z: 0.0123140016883199 * x - 0.0205076964334779 * y + 1.3303659366080753 * z
  };
  if (alpha !== void 0) {
    res.alpha = alpha;
  }
  return res;
};
var convertXyz50ToXyz65_default = convertXyz50ToXyz65;

// node_modules/culori/src/xyz65/definition.js
var definition27 = {
  mode: "xyz65",
  toMode: {
    rgb: convertXyz65ToRgb_default,
    xyz50: convertXyz65ToXyz50_default
  },
  fromMode: {
    rgb: convertRgbToXyz65_default,
    xyz50: convertXyz50ToXyz65_default
  },
  ranges: {
    x: [0, 0.95],
    y: [0, 1],
    z: [0, 1.088]
  },
  channels: ["x", "y", "z", "alpha"],
  parse: ["xyz", "xyz-d65"],
  serialize: "xyz-d65",
  interpolate: {
    x: interpolatorLinear,
    y: interpolatorLinear,
    z: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  }
};
var definition_default27 = definition27;

// node_modules/culori/src/yiq/convertRgbToYiq.js
var convertRgbToYiq = ({ r: r2, g, b, alpha }) => {
  if (r2 === void 0) r2 = 0;
  if (g === void 0) g = 0;
  if (b === void 0) b = 0;
  const res = {
    mode: "yiq",
    y: 0.29889531 * r2 + 0.58662247 * g + 0.11448223 * b,
    i: 0.59597799 * r2 - 0.2741761 * g - 0.32180189 * b,
    q: 0.21147017 * r2 - 0.52261711 * g + 0.31114694 * b
  };
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertRgbToYiq_default = convertRgbToYiq;

// node_modules/culori/src/yiq/convertYiqToRgb.js
var convertYiqToRgb = ({ y, i, q, alpha }) => {
  if (y === void 0) y = 0;
  if (i === void 0) i = 0;
  if (q === void 0) q = 0;
  const res = {
    mode: "rgb",
    r: y + 0.95608445 * i + 0.6208885 * q,
    g: y - 0.27137664 * i - 0.6486059 * q,
    b: y - 1.10561724 * i + 1.70250126 * q
  };
  if (alpha !== void 0) res.alpha = alpha;
  return res;
};
var convertYiqToRgb_default = convertYiqToRgb;

// node_modules/culori/src/yiq/definition.js
var definition28 = {
  mode: "yiq",
  toMode: {
    rgb: convertYiqToRgb_default
  },
  fromMode: {
    rgb: convertRgbToYiq_default
  },
  channels: ["y", "i", "q", "alpha"],
  parse: ["--yiq"],
  serialize: "--yiq",
  ranges: {
    i: [-0.595, 0.595],
    q: [-0.522, 0.522]
  },
  interpolate: {
    y: interpolatorLinear,
    i: interpolatorLinear,
    q: interpolatorLinear,
    alpha: { use: interpolatorLinear, fixup: fixupAlpha }
  }
};
var definition_default28 = definition28;

// node_modules/culori/src/round.js
var r = (value, precision) => Math.round(value * (precision = Math.pow(10, precision))) / precision;
var round = (precision = 4) => (value) => typeof value === "number" ? r(value, precision) : value;
var round_default = round;

// node_modules/culori/src/formatter.js
var twoDecimals = round_default(2);
var clamp = (value) => Math.max(0, Math.min(1, value || 0));
var fixup = (value) => Math.round(clamp(value) * 255);
var rgb = converter_default("rgb");
var hsl = converter_default("hsl");
var serializeHex = (color2) => {
  if (color2 === void 0) {
    return void 0;
  }
  let r2 = fixup(color2.r);
  let g = fixup(color2.g);
  let b = fixup(color2.b);
  return "#" + (1 << 24 | r2 << 16 | g << 8 | b).toString(16).slice(1);
};
var serializeHex8 = (color2) => {
  if (color2 === void 0) {
    return void 0;
  }
  let a = fixup(color2.alpha !== void 0 ? color2.alpha : 1);
  return serializeHex(color2) + (1 << 8 | a).toString(16).slice(1);
};
var formatHex = (c2) => serializeHex(rgb(c2));
var formatHex8 = (c2) => serializeHex8(rgb(c2));

// node_modules/culori/src/index.js
var a98 = useMode(definition_default2);
var cubehelix = useMode(definition_default3);
var dlab = useMode(definition_default4);
var dlch = useMode(definition_default5);
var hsi = useMode(definition_default6);
var hsl2 = useMode(definition_default7);
var hsv = useMode(definition_default8);
var hwb = useMode(definition_default9);
var itp = useMode(definition_default10);
var jab = useMode(definition_default11);
var jch = useMode(definition_default12);
var lab = useMode(definition_default13);
var lab65 = useMode(definition_default14);
var lch = useMode(definition_default15);
var lch65 = useMode(definition_default16);
var lchuv = useMode(definition_default17);
var lrgb = useMode(definition_default18);
var luv = useMode(definition_default19);
var okhsl = useMode(modeOkhsl_default);
var okhsv = useMode(modeOkhsv_default);
var oklab = useMode(definition_default20);
var oklch = useMode(definition_default21);
var p3 = useMode(definition_default22);
var prophoto = useMode(definition_default23);
var rec2020 = useMode(definition_default24);
var rgb2 = useMode(definition_default);
var xyb = useMode(definition_default25);
var xyz50 = useMode(definition_default26);
var xyz65 = useMode(definition_default27);
var yiq = useMode(definition_default28);

// vendor/openpaper-core/src/tokens/tokens.ts
var TOKEN_TYPE_ORDER = [
  "color",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "letterSpacing",
  "lineHeight",
  "opacity",
  "breakpoint",
  "container",
  "spacing",
  "radius"
];
function slugTokenName(name) {
  return name.replace(/[\s–—'"`.]+/g, "-").replace(/&/g, "-and-").replace(/[^a-z0-9_-]/gi, "").replace(/-+/g, "-").replace(/^-+|-+$/g, "").toLowerCase();
}
function tokenCssName(token) {
  return `--${slugTokenName(token.name)}`;
}
function orderedTokens(tokens) {
  const rank = new Map(TOKEN_TYPE_ORDER.map((t, i) => [t, i]));
  return tokens.map((t, i) => ({ t, i })).sort((a, b) => (rank.get(a.t.type) ?? 99) - (rank.get(b.t.type) ?? 99) || a.i - b.i).map((x) => x.t);
}
function globMatcher(pattern) {
  const parts = pattern.toLowerCase().split("*");
  const first = parts[0];
  const last2 = parts[parts.length - 1];
  return {
    test(value) {
      const s = value.toLowerCase();
      if (parts.length === 1) return s === first;
      if (s.length < first.length + last2.length || !s.startsWith(first) || !s.endsWith(last2)) return false;
      const end = s.length - last2.length;
      let pos = first.length;
      for (let i = 1; i < parts.length - 1; i++) {
        const part = parts[i];
        if (!part) continue;
        const at = s.indexOf(part, pos);
        if (at < 0 || at + part.length > end) return false;
        pos = at + part.length;
      }
      return true;
    }
  };
}
function filterTokens(tokens, filter2 = {}) {
  const types = filter2.types?.length ? new Set(filter2.types) : null;
  const re = filter2.namePattern ? globMatcher(filter2.namePattern) : null;
  return orderedTokens(tokens).filter((t) => (!types || types.has(t.type)) && (!re || re.test(tokenCssName(t))));
}
function tokenVars(tokens) {
  const vars = {};
  for (const t of tokens) vars[tokenCssName(t)] = t.value;
  return vars;
}
function resolveTokenValue(value, tokens, depth = 0) {
  if (depth > 16) return value;
  const byName = new Map(tokens.map((t) => [tokenCssName(t), t.value]));
  return value.replace(/var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,\s*([^)]*))?\)/g, (match, name, fallback) => {
    const v = byName.get(name);
    if (v !== void 0) return resolveTokenValue(v, tokens, depth + 1);
    return fallback?.trim() ? fallback.trim() : match;
  });
}
function fnvMix(h, n) {
  return Math.imul(h ^ n, 16777619) >>> 0;
}
function fnvStr(h, s) {
  let x = h;
  for (let i = 0; i < s.length; i++) x = fnvMix(x, s.charCodeAt(i));
  return x;
}
function tokensContentHash(tokens) {
  let h = 2166136261;
  for (const t of [...tokens].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
    h = fnvMix(h, 1);
    h = fnvStr(h, t.type);
    h = fnvMix(h, 31);
    h = fnvStr(h, t.id);
    h = fnvMix(h, 31);
    h = fnvStr(h, t.name);
    h = fnvMix(h, 31);
    if (t.description !== void 0) h = fnvStr(h, t.description);
    h = fnvMix(h, 31);
    h = fnvStr(h, JSON.stringify(t.value));
  }
  return h.toString(16).padStart(8, "0");
}

// vendor/openpaper-core/src/query/find-nodes.ts
var toRgb = converter_default("rgb");
function colorKey(value) {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("var(")) return null;
  const parsed = parse_default(trimmed);
  if (!parsed) return null;
  const rgb3 = toRgb(parsed);
  if (!rgb3) return null;
  const q = (n) => Math.round(Math.min(1, Math.max(0, n ?? 0)) * 255);
  return `${q(rgb3.r)},${q(rgb3.g)},${q(rgb3.b)},${q(rgb3.alpha ?? 1)}`;
}

// vendor/openpaper-core/src/model/text-runs.ts
var TEXT_RUN_PROPS = [
  "color",
  "fontWeight",
  "fontStyle",
  "fontFamily",
  "fontSize",
  "letterSpacing",
  "textDecoration",
  "textDecorationLine",
  "textDecorationColor",
  "textDecorationStyle",
  "textDecorationThickness",
  "textUnderlineOffset",
  "textTransform",
  "backgroundColor"
];
var RUN_PROPS = new Set(TEXT_RUN_PROPS);
var RUN_DEFAULTS = {
  fontWeight: ["400", "normal"],
  fontStyle: ["normal"],
  letterSpacing: ["normal"],
  textDecoration: ["none"],
  textDecorationLine: ["none"],
  textTransform: ["none"],
  backgroundColor: ["transparent"]
};
var COLOR_PROPS = /* @__PURE__ */ new Set(["color", "backgroundColor", "textDecorationColor"]);
var INK_PROPS = ["color", "fontWeight", "fontStyle", "textTransform"];
var NOT_HOISTED = /* @__PURE__ */ new Set(["backgroundColor"]);
var TAG_RUN_STYLES = {
  b: { fontWeight: "700" },
  strong: { fontWeight: "700" },
  i: { fontStyle: "italic" },
  em: { fontStyle: "italic" },
  u: { textDecoration: "underline" },
  ins: { textDecoration: "underline" },
  s: { textDecoration: "line-through" },
  strike: { textDecoration: "line-through" },
  del: { textDecoration: "line-through" },
  mark: { backgroundColor: "#ffff00", color: "#000000" },
  code: { fontFamily: "monospace" },
  kbd: { fontFamily: "monospace" },
  samp: { fontFamily: "monospace" }
};
var DECORATION_LINES = /^(underline|overline|line-through)(\s+(underline|overline|line-through))*$/;
function combineDecoration(outer, inner) {
  if (!outer || outer === "none") return inner;
  if (inner === "none") return outer;
  if (!DECORATION_LINES.test(outer) || !DECORATION_LINES.test(inner)) return inner;
  return [.../* @__PURE__ */ new Set([...outer.split(/\s+/), ...inner.split(/\s+/)])].join(" ");
}
function inlineRunStyles(tag, own, outer) {
  const s = { ...outer };
  const set = (k4, v) => {
    s[k4] = k4 === "textDecoration" || k4 === "textDecorationLine" ? combineDecoration(s[k4], v) : v;
  };
  for (const [k4, v] of Object.entries(TAG_RUN_STYLES[tag] ?? {})) set(k4, v);
  for (const k4 of TEXT_RUN_PROPS) {
    const v = k4 === "color" ? own.WebkitTextFillColor ?? own.color : own[k4];
    if (v !== void 0) set(k4, v);
  }
  return s;
}
function sameValue(prop, a, b) {
  if (a === b) return true;
  if (a === void 0 || b === void 0) {
    const v = a ?? b;
    return RUN_DEFAULTS[prop]?.includes(v) ?? false;
  }
  if (COLOR_PROPS.has(prop)) {
    const ka = colorKey(a);
    return ka !== null && ka === colorKey(b);
  }
  if (prop === "fontWeight") return (a === "normal" ? "400" : a === "bold" ? "700" : a) === (b === "normal" ? "400" : b === "bold" ? "700" : b);
  return false;
}
function sameStyles(a, b) {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k4) => b[k4] !== void 0 && sameValue(k4, a[k4], b[k4]));
}
function cloneRuns(runs) {
  return runs.map((r2) => r2.styles ? { text: r2.text, styles: { ...r2.styles } } : { text: r2.text });
}
function ownStyles(styles, base) {
  const out = {};
  for (const [k4, raw] of Object.entries(styles ?? {})) {
    if (!RUN_PROPS.has(k4)) continue;
    const v = normalizeStyleValue(k4, raw);
    if (v === null || sameValue(k4, v, base[k4])) continue;
    out[k4] = v;
  }
  return out;
}
function normalizeRuns(input, base) {
  const runs = input.filter((r2) => r2.text !== "").map((r2) => ({ text: r2.text, styles: ownStyles(r2.styles, base) }));
  runs.forEach((r2, i) => {
    if (/\S/.test(r2.text)) return;
    const from = runs[i - 1] ?? runs[i + 1];
    if (!from) return;
    for (const k4 of INK_PROPS) {
      if (from.styles[k4] === void 0) delete r2.styles[k4];
      else r2.styles[k4] = from.styles[k4];
    }
  });
  const merged = [];
  for (const r2 of runs) {
    const prev = merged[merged.length - 1];
    if (prev && sameStyles(prev.styles, r2.styles)) prev.text += r2.text;
    else merged.push(r2);
  }
  if (merged.length <= 1) {
    const hoist = { ...merged[0]?.styles };
    const kept = {};
    for (const k4 of Object.keys(hoist)) {
      if (!NOT_HOISTED.has(k4)) continue;
      kept[k4] = hoist[k4];
      delete hoist[k4];
    }
    if (Object.keys(kept).length) return { runs: [{ text: merged[0].text, styles: kept }], hoist };
    return { hoist };
  }
  return { runs: merged.map((r2) => Object.keys(r2.styles).length ? r2 : { text: r2.text }), hoist: {} };
}

// vendor/openpaper-core/src/model/transaction.ts
function readerOf(doc) {
  return {
    getNode: (id) => doc.nodes[id],
    getPage: (id) => doc.pages[id],
    getPageList: () => doc.pageList,
    getTokens: () => doc.tokens,
    getKeyframes: () => doc.keyframes,
    getThread: (id) => doc.comments[id],
    allNodes: () => Object.values(doc.nodes),
    fileId: doc.id,
    fileName: doc.name
  };
}
function cloneNode(n) {
  return {
    ...n,
    children: [...n.children],
    styles: { ...n.styles },
    ...n.attrs ? { attrs: { ...n.attrs } } : {},
    ...n.textRuns ? { textRuns: cloneRuns(n.textRuns) } : {},
    ...n.imageGeneration ? { imageGeneration: { ...n.imageGeneration } } : {}
  };
}
function sameRecord(a, b) {
  if (a === b) return true;
  if (!a) return false;
  const keys = (o) => Object.keys(o).filter((k4) => o[k4] !== void 0);
  const ka = keys(a);
  const kb = keys(b);
  return ka.length === kb.length && ka.every((k4) => JSON.stringify(a[k4]) === JSON.stringify(b[k4]));
}
var Transaction = class {
  constructor(base) {
    this.base = base;
    this.counters = { ...base.counters };
  }
  base;
  touched = { nodes: /* @__PURE__ */ new Map(), pages: /* @__PURE__ */ new Map(), comments: /* @__PURE__ */ new Map() };
  whole = {};
  nameValue;
  counters;
  get fileId() {
    return this.base.id;
  }
  get fileName() {
    return this.nameValue ?? this.base.name;
  }
  get(part, id) {
    const touched = this.touched[part];
    if (touched.has(id)) return touched.get(id) ?? void 0;
    return this.base[part][id];
  }
  put(part, id, record) {
    this.touched[part].set(id, record);
  }
  wholeValue(part) {
    return this.whole[part] ?? this.base[part];
  }
  // ---- reads -------------------------------------------------------------
  getNode(id) {
    return this.get("nodes", id);
  }
  getPage(id) {
    return this.get("pages", id);
  }
  getThread(id) {
    return this.get("comments", id);
  }
  getPageList() {
    return this.wholeValue("pageList");
  }
  getTokens() {
    return this.wholeValue("tokens");
  }
  getKeyframes() {
    return this.wholeValue("keyframes");
  }
  getUsers() {
    return this.wholeValue("users");
  }
  *allNodes() {
    for (const n of Object.values(this.base.nodes)) {
      if (!this.touched.nodes.has(n.id)) yield n;
    }
    for (const n of this.touched.nodes.values()) if (n) yield n;
  }
  // ---- writes ------------------------------------------------------------
  /** Mint a fresh node id. */
  nextNodeId() {
    let id = formatNodeId(++this.counters.nodes);
    while (this.getNode(id)) id = formatNodeId(++this.counters.nodes);
    return id;
  }
  /** Mint a fresh page id. */
  nextPageId() {
    let id = formatPageId(++this.counters.pages);
    while (this.getPage(id)) id = formatPageId(++this.counters.pages);
    return id;
  }
  putNode(node) {
    this.put("nodes", node.id, node);
  }
  /** Clone-then-mutate a node. Returns the new record, or undefined if missing. */
  updateNode(id, fn5) {
    const current = this.getNode(id);
    if (!current) return void 0;
    const draft = cloneNode(current);
    fn5(draft);
    this.put("nodes", id, draft);
    return draft;
  }
  removeNodeRecord(id) {
    this.put("nodes", id, null);
  }
  putPage(page) {
    this.put("pages", page.id, page);
  }
  removePage(id) {
    this.put("pages", id, null);
  }
  putThread(thread) {
    this.put("comments", thread.id, thread);
  }
  removeThread(id) {
    this.put("comments", id, null);
  }
  setPageList(list) {
    this.whole.pageList = list;
  }
  setTokens(tokens) {
    this.whole.tokens = tokens;
  }
  setKeyframes(keyframes) {
    this.whole.keyframes = keyframes;
  }
  putUser(user) {
    this.whole.users = { ...this.getUsers(), [user.userId]: user };
  }
  setName(name) {
    this.nameValue = name;
  }
  /**
   * Make the document `target`'s content (another branch, an older version), changing only what differs.
   * Comment threads are replaced too when `comments` is set; comment authors are only ever added.
   */
  replaceWith(target, opts) {
    for (const part of KEYED_PARTS) {
      if (part === "comments" && !opts.comments) continue;
      const current = this.base[part];
      const wanted = target[part];
      for (const [id, record] of Object.entries(wanted)) if (!sameRecord(current[id], record)) this.put(part, id, record);
      for (const id of Object.keys(current)) if (!wanted[id]) this.put(part, id, null);
    }
    for (const part of WHOLE_PARTS) {
      if (part === "users") continue;
      if (JSON.stringify(this.base[part]) !== JSON.stringify(target[part])) this.whole[part] = target[part];
    }
    if (opts.comments) {
      for (const user of Object.values(target.users)) if (JSON.stringify(this.base.users[user.userId]) !== JSON.stringify(user)) this.putUser(user);
    }
    if (this.base.name !== target.name) this.setName(target.name);
    this.counters.nodes = Math.max(this.counters.nodes, target.counters.nodes);
    this.counters.pages = Math.max(this.counters.pages, target.counters.pages);
  }
  get hasChanges() {
    return KEYED_PARTS.some((part) => this.touched[part].size > 0) || WHOLE_PARTS.some((part) => this.whole[part] !== void 0) || this.nameValue !== void 0 || this.counters.nodes !== this.base.counters.nodes || this.counters.pages !== this.base.counters.pages;
  }
  /** Build forward + inverse patches and the resulting document. */
  commit() {
    const base = this.base;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const patch = { meta: { updatedAt: now } };
    const inverse = { meta: { updatedAt: now } };
    for (const part of KEYED_PARTS) {
      const touched = this.touched[part];
      if (!touched.size) continue;
      const before = base[part];
      const fwd = { upsert: [], remove: [] };
      const inv = { upsert: [], remove: [] };
      for (const [id, value] of touched) {
        const old = before[id];
        if (value) fwd.upsert.push(value);
        else if (old) fwd.remove.push(id);
        if (old) inv.upsert.push(old);
        else if (value) inv.remove.push(id);
      }
      patch[part] = fwd;
      inverse[part] = inv;
    }
    for (const part of WHOLE_PARTS) {
      if (this.whole[part] === void 0) continue;
      patch[part] = this.whole[part];
      inverse[part] = base[part];
    }
    if (this.nameValue !== void 0) {
      patch.meta.name = this.nameValue;
      inverse.meta.name = base.name;
    }
    if (this.counters.nodes !== base.counters.nodes || this.counters.pages !== base.counters.pages) {
      patch.meta.counters = { ...this.counters };
    }
    return { doc: applyPatch(base, patch), patch, inverse };
  }
};

// vendor/openpaper-core/src/model/tree.ts
var MAX_DEPTH = 1e4;
function firstPageId(doc) {
  return doc.pageList.find((p4) => p4.type === "page" && doc.pages[p4.id])?.id ?? null;
}
function pageIdOfNode(reader, nodeId) {
  const root = pageRootOfNode(reader, nodeId);
  if (!root) return null;
  const direct = pageIdFromRootId(root.id);
  if (direct && reader.getPage(direct)?.rootId === root.id) return direct;
  for (const item of reader.getPageList()) {
    if (item.type === "page" && reader.getPage(item.id)?.rootId === root.id) return item.id;
  }
  return null;
}
function pageRootOfNode(reader, nodeId) {
  let node = reader.getNode(nodeId);
  let guard = 0;
  while (node && guard++ < MAX_DEPTH) {
    if (node.component === "PageRoot") return node;
    if (!node.parentId) return null;
    node = reader.getNode(node.parentId);
  }
  return null;
}
function isArtboard(reader, node) {
  if (!node || !node.parentId || node.component === "PageRoot") return false;
  return reader.getNode(node.parentId)?.component === "PageRoot";
}
function artboardOf(reader, nodeId) {
  let node = reader.getNode(nodeId);
  let guard = 0;
  while (node && guard++ < MAX_DEPTH) {
    if (node.component === "PageRoot") return null;
    if (isArtboard(reader, node)) return node;
    node = node.parentId ? reader.getNode(node.parentId) : void 0;
  }
  return null;
}
function ancestorsOf(reader, nodeId) {
  const out = [];
  let node = reader.getNode(nodeId);
  let guard = 0;
  while (node?.parentId && guard++ < MAX_DEPTH) {
    const parent = reader.getNode(node.parentId);
    if (!parent) break;
    out.push(parent);
    node = parent;
  }
  return out;
}
function isAncestorOf(reader, ancestorId, nodeId) {
  return ancestorsOf(reader, nodeId).some((n) => n.id === ancestorId);
}
function childrenOf(reader, node) {
  return node.children.map((id) => reader.getNode(id)).filter((n) => !!n);
}
function descendantsBfs(reader, node) {
  const out = childrenOf(reader, node);
  for (let i = 0; i < out.length; i++) {
    for (const child of childrenOf(reader, out[i])) out.push(child);
  }
  return out;
}
function subtreeOf(reader, rootId) {
  const out = [];
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop();
    const node = reader.getNode(id);
    if (!node) continue;
    out.push(node);
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
  }
  return out;
}

// vendor/openpaper-core/src/model/document.ts
var SCHEMA_VERSION = 1;
function pageRootNode(pageId) {
  return {
    id: pageRootIdFor(pageId),
    component: "PageRoot",
    label: "(page root)",
    parentId: null,
    children: [],
    styles: {},
    isVisible: true,
    isLocked: false
  };
}
function newPageRecord(id, name, icon = null) {
  return { id, name, icon, rootId: pageRootIdFor(id) };
}
function createDocument(opts = {}) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const page = newPageRecord(formatPageId(1), "Page 1");
  const root = pageRootNode(page.id);
  return {
    schemaVersion: SCHEMA_VERSION,
    id: ulid(),
    name: opts.name?.trim() || "Untitled",
    createdAt: now,
    updatedAt: now,
    pageList: [{ type: "page", id: page.id }],
    pages: { [page.id]: page },
    nodes: { [root.id]: root },
    tokens: [],
    keyframes: [],
    comments: {},
    users: {},
    counters: { nodes: 0, pages: 1 }
  };
}
function normalizeDocument(raw) {
  if (!raw || typeof raw !== "object") throw new Error("Not an OpenPaper document");
  const doc = raw;
  if (doc.schemaVersion !== SCHEMA_VERSION) throw new Error(`Unsupported schemaVersion ${String(doc.schemaVersion)}`);
  if (!doc.id || !doc.nodes || !doc.pages || !Array.isArray(doc.pageList)) throw new Error("Malformed OpenPaper document");
  doc.tokens ??= [];
  doc.keyframes ??= [];
  doc.comments ??= {};
  doc.users ??= {};
  doc.counters ??= { nodes: Object.keys(doc.nodes).length, pages: Object.keys(doc.pages).length };
  for (const node of Object.values(doc.nodes)) {
    node.children ??= [];
    node.styles ??= {};
    node.isVisible ??= true;
    node.isLocked ??= false;
  }
  return doc;
}

// node_modules/entities/dist/decode-codepoint.js
var c1 = [
  8364,
  0,
  8218,
  402,
  8222,
  8230,
  8224,
  8225,
  710,
  8240,
  352,
  8249,
  338,
  0,
  381,
  0,
  0,
  8216,
  8217,
  8220,
  8221,
  8226,
  8211,
  8212,
  732,
  8482,
  353,
  8250,
  339,
  0,
  382,
  376
];
function isInvalidCodePoint(codePoint) {
  return codePoint === 0 || codePoint >= 55296 && codePoint <= 57343 || codePoint > 1114111;
}
function replaceCodePoint(codePoint) {
  if (isInvalidCodePoint(codePoint)) {
    return 65533;
  }
  if (codePoint >= 128 && codePoint <= 159) {
    return c1[codePoint - 128] || codePoint;
  }
  return codePoint;
}
function replaceCodePointXML(codePoint) {
  return isInvalidCodePoint(codePoint) ? 65533 : codePoint;
}

// node_modules/entities/dist/internal/decode-shared.js
var BASE91_INVERSE = /* @__PURE__ */ (() => {
  const table = new Uint8Array(127);
  let code = 0;
  for (let char = 33; char <= 126; char++) {
    if (char !== 34 && char !== 36 && char !== 92) {
      table[char] = code++;
    }
  }
  return table;
})();
function decodeTrieDict(input, resultLength, atomCount, dict1AtomCount, ngramCount, dictSize) {
  const base = 91;
  const inputLength = input.length;
  const twoCharBias = dictSize * (base - 1);
  let pos = 0;
  const readSlotCode = () => {
    const c13 = BASE91_INVERSE[input.charCodeAt(pos++)];
    return c13 < dictSize ? c13 : c13 * base - twoCharBias + BASE91_INVERSE[input.charCodeAt(pos++)];
  };
  const dict2AtomCount = atomCount - dict1AtomCount;
  const slotCount = atomCount + ngramCount;
  const single = new Int32Array(slotCount);
  single.fill(-1, dict1AtomCount, dictSize);
  single.fill(-1, dictSize + dict2AtomCount, slotCount);
  const start = new Int32Array(slotCount);
  const length = new Int32Array(slotCount);
  function decodeDelta(count, off) {
    let previous = 0;
    let slot = off;
    const end = off + count;
    while (slot < end) {
      const code = BASE91_INVERSE[input.charCodeAt(pos++)];
      if (code < 89) {
        previous += code;
        single[slot++] = previous;
      } else if (code === 89) {
        let runLength = BASE91_INVERSE[input.charCodeAt(pos++)] + 2;
        while (runLength--)
          single[slot++] = ++previous;
      } else {
        const next = BASE91_INVERSE[input.charCodeAt(pos++)];
        previous += 89 + // eslint-disable-next-line unicorn/prefer-minimal-ternary -- branches read a different number of side-effecting input bytes
        (next < 90 ? next * base + BASE91_INVERSE[input.charCodeAt(pos++)] : BASE91_INVERSE[input.charCodeAt(pos++)] * 8281 + BASE91_INVERSE[input.charCodeAt(pos++)] * base + BASE91_INVERSE[input.charCodeAt(pos++)]);
        single[slot++] = previous;
      }
    }
  }
  decodeDelta(dict1AtomCount, 0);
  decodeDelta(dict2AtomCount, dictSize);
  const references = new Int32Array(ngramCount * 2);
  let poolSize = 0;
  let ngramIndex = 0;
  function readNgramReferences(count, startSlot) {
    for (let index = 0; index < count; index++) {
      const slot = startSlot + index;
      const a = readSlotCode();
      const b = readSlotCode();
      references[ngramIndex * 2] = a;
      references[ngramIndex * 2 + 1] = b;
      ngramIndex += 1;
      start[slot] = poolSize;
      const entryLength = (single[a] < 0 ? length[a] : 1) + (single[b] < 0 ? length[b] : 1);
      length[slot] = entryLength;
      poolSize += entryLength;
    }
  }
  readNgramReferences(ngramCount - dictSize + dict1AtomCount, dictSize + dict2AtomCount);
  readNgramReferences(dictSize - dict1AtomCount, dict1AtomCount);
  const pool = new Uint16Array(poolSize);
  let write = 0;
  for (let index = 0; index < ngramIndex; index++) {
    for (let half = 0; half < 2; half++) {
      const source = references[index * 2 + half];
      const value = single[source];
      if (value < 0) {
        let read = start[source];
        const readEnd = read + length[source];
        while (read < readEnd)
          pool[write++] = pool[read++];
      } else {
        pool[write++] = value;
      }
    }
  }
  const out = new Uint16Array(resultLength);
  let outIndex = 0;
  while (pos < inputLength) {
    let slot = BASE91_INVERSE[input.charCodeAt(pos++)];
    if (slot >= dictSize) {
      slot = slot * base - twoCharBias + BASE91_INVERSE[input.charCodeAt(pos++)];
    }
    const value = single[slot];
    if (value < 0) {
      let read = start[slot];
      const readEnd = read + length[slot];
      while (read < readEnd)
        out[outIndex++] = pool[read++];
    } else {
      out[outIndex++] = value;
    }
  }
  return out;
}

// node_modules/entities/dist/generated/decode-data-html.js
var htmlDecodeTree = /* @__PURE__ */ decodeTrieDict("!}.&u%}'&}*'~!6*)%&,~!J~!J~%L~y<~!R,~~%Lu~~#GD~~#|)1#%}^%}2%+#.##%##%}&%##%'#%##&%#%#'%#&#%#&#'#%%#&#%##%#)%''%&%#%#'%#%%#%%}%%%#%#&(23#%%#&-%0%('1#(##%#'##+%'*.:1}#%#6-+(%'%%#%%%}#L'2351&('%}&/N'(0(/*-%(%%}#'+&T%7.2}#&%&#%#36/5##%&%%#&#%%#))2%%##%&&'0~!#*+&'%1~!%).'3q?&%'1~!.##%6(~!+%%%(Gw'rT~!E#<nA%#jZ~!H%(~!42##~!*31&~!G%U~#)5~#`3~!J~!Z~%]~%Y~%C~!q~!u~#kz~%#~!6'~!D~!U~!?~#T~!c%~!G#'~%7|~!G~!J~!G&~#pb~(Df}#%}*&}#%##%##%##&#-}&'#'&%#.++}%mI,#,@&(}*%}*'%&##&#%##%}&0}#.},U},%}+%}&%}#%##&}B%(}(%}+%)})%##%#&}&%##%&}<%}>%#%&}*%}(%}9%}/%})%}*%}*%}?&}&%}3%}&*#%})%#%#)}#&#-#+*%E%%'%'#%}#*V##&##I}#&&##%&%#&&Qf%%))w/0+&%#(#.%-''''++++7}>%4'',##1,#%#&%##&#'##&#*#9)%&%}#*}%,#+P(%A&%#'&##wSD',9E00#y#@}(+}&%&>~!#~!X}#*}(&&}(&}(,%}%&#+&}#&}I%#%}%)#(},'%#*}4%%#%}(''}#/##(##),%-##%%)#&}(.}&%#&}%%}*&#%},&&}&%}#%*'#%})%}D&}&%}-&}6&#&}-,%}#%})-(~+`~,=?~I9'9%~!,#%})%})%}@%}?%}(~!?~#<~#pP~#BG~#=1#%K+~#?#~%;)~#A~#mF1~#A'~'X%'~#lR~#N~'N~#r~#m#-~#i'?%#'%~#B%##%,%#~#_%#0%~#]732~,w~2+#:&#%&'0%&>%}#>##F+)#%&&#(+_}4&}-%}(&}@&}O7Fdf0@+/v4}&WU##&/0#&'('B#%}.%}'+#%}#%%&#&%#%##+#&#)#6#'#.},%}c%},%#%##%&#&%#&~#>'*-.%##%##%}#%%}%'~#)D1}#%*&~#_%%'(~#S2%'.}#~#=##*'*-%}&'%'##&&~'E%.#&~#M4}%%##&'%#~#O1##%&#'+~#<B%##%%'%+~#;#@%}#&%#&&%#(~#H1}'%'##&&~#?A}&'~#D#%32}'&&&&~#[}'(#%}'~#;C})&}%%#%~#=&%,3}%'(#%%~#^'#&&)#%'~#Y%-~#d-%'~#^%%&#&&&}#~#b~2t*&'~&(~&@~0%~e~3}%*''0})&}+~!9##-}#%-hD*)1fC#%/&/fB#40~!+#)*4~!+~!K'&:~!/*7~!.#~!H~!L':~%x&~!H#~!*~%1~!I#~!+A~#p'~!F~~#-#~,,(~.Z~!V~%;'B'mq-W~!N~%I%#&&#&}#%},%%}'%}+X#%}#&}(%}'%}<%}#%}%%'}'%}:~![)9@~%>~#UA%-%##&~!C%~!-.9:~!1~!-^2/:a~!y,D*J#-5)/4~%23,~#G~!L1~!0X3`~!2+~!!0-~&E~!W~!o,>Y&]~%cZx_&~#O*9#A#'#+I'%#)~!0B*-5A+-((F&*M#)(-7-5+'-3a5Vi~!Y~!?+[)%3),ERHm~!+:D,VG.+)?fB%%*(%)'(#&80%1'8`K8?`+'Z#&O&'H5#*9)A%%5&3))0%39+.*7#()&&*=4@**L)<'_&*+..;(#*+)./&0#3)%')-8(4ixD(&.}%,('aI:,)%,k2231T)I'#/-W7,/'Q#.'Y24+h')37</31&83##&0#),H(?'&?/1##%#&&#%''-%&&&#(&''&#.-'%#%%(,')*'&#&#'##%(%(#%('#&##%%%%('%#%#%%#%#&%##h>w+v<ayvyvcg.uuhKr}g/v|g>u9i[~>g5uI~=RvdwEg;v/g;uk!!TTSx]@RT!U!#!@VBRUU!'UTe-d0c`e&gSdicedFcrdTaqb.kYcAohdYd@a3e+d}dMdtd.aJ#bqcK`dle/e.e'dwdPdodddjbEb}ogd^ofdpduc6j?l%d{drdqc)d7bacOdQ%T#Y)X.sR[yH>6Vyv3[xwLu>vo'!*.[yBacahoj>6Rew3[xqdZa#!a&#^(X-[yG>6Vyu3[xvg3sEr|g.u/Ri9db0T#^(Xa)!-[y;>6Vylg4wKs{JwNZt3@3r=c4Z([xlg;wKt!cpq's@v7A'*a(a+!-a#[y<3Dt?3Dt'>6Vym3[xmg9rxsNJwLZt4~?r?db1T#`-!(Xa,!0[yS>6Vz%NuQs.g4wKtnJwNZtS@3r>c4Z([y%g;wKtrdga8!a(!#&T*Y-Xa#!a0<or[yc3Dtq>6Vz43[y3JwNZtf@3s!Ju}!%Dti:pm3c_%X#tjB5pkd6q!r]u?voC'*-a.a2!0a&a+[yI3DtI3Ds~3DtH>6Vyw3[xx;:s#~<5pKJwNZtE@3r~d`a)!a2T#a.(!+U.X1[yT3Dt`3Dtv>6Vz&3[y&g9rxwzcxstPu.<rAJwLZtT~?r@dZa%!a.&^*Za(/Reu[ya>6Vz23[y1g3sEr}wkg{NuQRg{ci(U#5@b`~,cg#U(2WnH5wugcRh7dX#T(Y,a'Ta!!a,[yZ<]mj>6Vz,3[y+Pv#5ReZKu+=,%!H}7ABwkaS?Rh:BcW(X#<]mrj:ubv/ARekdg%!(!a.*Ta(Y.X1!#sP>Rl*Dt6[y>>6Vyo3Wf*jOvuumvuRgRJuq*!:9<B@bX~3jVv&v@s@5Re[d/rQt{uAvo&a&a*)a2!,0Wf!3Dt0=Bs'>6Re}3[xy~<5s%JwJZt1~Gs)c;&!#2sJkNuXvzq7rxu,Re8dka4!a8(aEZ+a@Y.X1Xa)[yd=Bs(3DtP>6Vz53[y4cX#X&Re:avRe9~<5s&JwJZtQ~Gs*i^rzvdRg+Jv{%!2sbB@bX}kdga,!Za?&^*T1/!a'Dt+[y6>6Vyf3Wf%g/u;s4hGu6?Rh-JvZ,!c%#&RoX54Rivj7uyvf8RgTKvZB%*!2sGh<vu5Rgq<=C::9bb~#dZ#T&Ta6Y.X*Dt>[y93Wf)coZ(T,6VyifluvRgC@95@B@bX~/hFu34cC#T,k/unq8w8Q5RkUklwQuzunq8w8Q5Rk8d/rJu?v8w9)-&!a0a;a&aIWejg3sEr/h1s<DtDJvyZqY5aws3Jvy!&Wei~Hr1:au5@Bag>23E~5c:Z&bX};kKv?w&unuVu5Rjc;>bs)#~@:Rh.=ay<a]C;b`}Vd6s/t{uAvoaxa()!a,a7%-a#a2Dt,[yF2Wo[>6Vyt3[xuNuPRi&NuPwpi#RoWh?vf8Ri%Jv]!%Ri:KvxD!.'2WeAjZu`q9rxu,Re7woeAg-unLq(qA_/*2Wg_g3u5q^9:4E}/jTrxrzv=Wkkd~0UX#^^Xa-a1a5T&a=U1a'*aEa]!a*aPaA-adok[y54Rn>;:p3~Dp5g9rpsFNvZqjg3uJp4~<5p0Pw;5qlJwNZt*@3p1Pw:5p/Ou!5p2JvG'!6Vye=<qnJvh_[xhg3v,Rh3kOwOw-sDuev/Re^dha[a%!%!a+#Ta7)-5TaCaO!aka!a)sf[yb2>Rl!9ARiq5E}Qg=ucRkBE|oJrJ_@Wk~@Wk{JrJ_@Wk|@WkyJrJ_@Wk}@WkzJvO_[y2g-vMRmiKuYC!)&>Ri;>Ri<@3RkNc](X#@9Rk=g5vuRmhKvDB!+'=]meg3u4Rmgd)#Y'Vz3CARmfd`a+!%T'!+#Ta1Ta6TaM-sTDt9[yA9sYd'%Y#s[[xpj:ueunaXRgEjRq,v-vuqdd2'`#6Rev<32@5>:2<E}5xIo9a*X#Y(;5RePJvD_g>vyRgNj8w)v8<wggs:RgXiZt|vjx,hSq3ah!-(~@:Ro/Ou!5RhWj^v(pyw8unRhUdx-UY#^Ua.a3a70!)%UX1TaDa)'omRiRRhE[y:3Dsz=Br,>6Vyj3[xkg6ruwjcqsrPw;5r*Ku]D'Zt-@3r(~?r.i[vwv]dU1a--U#`a4(g/vsRhPOu!5RhLj:rmu9Wo!~@:wdh@g/vsRiTjXuvvNr}:RhBj^v(pyw8unRn]dz1UYa'a+^Y(!aETZalaRY.Ta?a4[yDJw1!#qLsW>6Vyrfzq-pLflpwRe|Js>%!Dt@3Dt&Jvy_[xs~HrnjMuwpsw'RecKu+D#'!t<~Grl~?rjg5u-x,gwp{ah!-(~@:Rg~Ou!5Rh'jXuvvNr}:Rh#cW#X/c;&!#2sLi[v7u7RgpJv)(!iLrxu,Re6j7v@s@5Se[e7d`aW!Za(a`T.a#!a3!&aDa-!9)Dt_=6s+3[x~~DR|h~DS6avhGun5RkZj3w)v-]mkKunB!&*]kb97R|i<ARk<c:Z(6Vy}Juh'!wziMRoS:F|vkLuauJv5vtvQRh1d='T+Y#VyO~DR|jcF#T'7R|g97R|kJv3'!ay<Rj,Jvh&!:ReXcsa6*a+#a#_aIRf9aLRf?c,Z&Rf5Rf7c.Z&Rf;Rf>cQ#%T'p-Rf8Rf=ct#%'(*!,p,Rf4p+Rf6Rf:Rf<d~'Ua%U*^UYa(!a,-!#a4YaTalaEX0a8a<Weo3Dt/3Dsx=Br93Wen~Dr;~<5p<JwNZt2@3p=Pw:5p;Ou!5r3c7&!#:p>3Ds}KvGB)_6Vyk2sM=<r7x'eovA(!hFu1ARf}cV#X&@r5j6rvwQa^Rf3c=Za'wkghJv__g;unRggA53B9=b^}%j6uduo5Jq;!(hIv%2Re`Ou4ARe_e%a#^^^Xa&!a*a2!&a6YaP!*ad!#a:aE/5Rn?[y@>6Vyp;:pE~DrY~<5pBJwNZt8@3pCh=rt3rWPw:5pAJup_[xoNuPpF9c!#'45pD5ARn)d8#X'X*3@rU72s]h>v<<sSjJpqvewOJq/(!hNw'5ReBk0s2u3w/w'5ReE5@Jq.!a+JQ!&WeU23d(#Y&RjG5]jBk!u7w&u0udARjEe#+^^^Ub#!a2/a`Z(agT1!a-a;|@TaG!aS[yV=Re~fow'RguNuPRe?bz#'>RoUWeL>:Cbb|?JwPZtVg6ruRmzJvD'!6Vz(g/vmRh~Jvy_[y(g9voRgyx*cy(#2>Ri2B9b]~9kIw9u7rluJu3Rg]dI#a%UY'@=p%CAx.gQZ&RhwwygtRm{x5g_Z'+ABqR9Woa=Bp&dV#^*Xa'!&@o{g4v]Rk;Jv{!%Rk[wkkiA5RkiwwfUB=x,fUuqC&*!>RfTg8v0RfV~ARfSd;rJsAuAv9wR'ae+/aO!a@aza/a#[yQ@Wg!2Wemg3sEr0JvB_g>uvReWg2v+Re=KupB_+[y!2AbY~-~Hr2AJwD!(h<~El>h<~El?Kun@+_:9b`}Kg-v/Ri3g;vtwyk_9]k_d=&T#*U.6qh@Ab`|K9:H|CJv[!&3Dtex'fDwC%!Rf[9WlMd[(^X,!a%Z06Vz!@WgBg=v~Rgvg,QRe@awd,#Y+jTv|Q~EfWj]uNr|~FRfXdy#Y&^Ua%!aO.!(a)Ua;=!a@aKap!a-,a!Ta]a[rSa]p?[y82sK=Bq~;:p:~<5p8Pw:5p7d'#Y'Wf(;RnRi[u4w&RgJJvG'!6Vyh=<r#ijuuv/sIKuYD'ZtG@3p9~Gr&d2#`(g<vtRgFj`u5w&rqpxRf2CJuY!+:wfnTOu!5Rg}jNs1ucv&RfwJvA!&3@q|BDcC#T,k/unq8w8Q5RkTklwQuzunq8w8Q5Rk9dga#!a'!a=#a0!:+Tb*b@aO.a4!aba8aFJv^}?!VyR~Dr<g;u%Rn.~<5p[x'e`wNZtR@3p]Pw:5pZhNvjBp.woe_g5u-r4JwF!%DtO3:ooc7&!#:p^3DtpLuGw(!+%)Dtk6Vz#2sd=<r8d'#Y([y#<x3gJt`w@!)%}MRiowzikRij=]ilxAf3,U(#B2Rf#g0v-Rm[ck{`U#]giKv3>)!&6Ri154s,KuGB_%@r68r:dJ|t`#X(9<E|u2@H|rx3gJu?w'!+'1Nu7Reg4=H~+9<wxgY95Rm]xLggZ-`(X}U2:Ri4h<uOawRmsJv__5@bb{jbV~3dka#a'a]!,#a+U=a>b6a3b%!/aKa/)!arwve^VyJ;:pR~DpTg3uJpS~<5pOPw;5qmPw:5pNOu!5pQJvG'!6Vyx=<qoJvA!{~Jup!%@qk7Rn/KvyD!}''[xz;>wkh'?Rh,x8gyt`w5D!&),(SgyccRgztJ@3pPB5p#d'(Y#<]mmifubw&RgoJvE&!82s^JvF&!8Rf,ADb]~;x=h'rNu]vK!,%'*0RnORh)4Rh*AqQg-vaRnNg;wHwkh'ba~4cE#Ta*x3gctyw@'!+%RnFRnD<4Rn@hFvK5RnCxWg[#`&a0Ua()`1Rm75Rg[c]%X#qi8Rg^NvdRj>BwzgZauwji7Rm6A4wgg]d1#&(*,.0a#Rm;Rm<Rm=Rm>Rm?Rm@RmARmBe%#^^^Xaea?aC/b+(,!a+a#!a/!>a&Ta<aKbD!2wphBRnk[yPw}hE|.=Br-3Dtm>6Vy~g6urRf.x,hPrNav!%'RnqRo%Ro#Nu;q[Pw;5r+JwNZtM@3r)d'#Y'Weh;xChL#`&RnmRnoKu}>%(!Rne~Bs-;2wjcussJv+'!aYSO}6@B<5?ba~8LrNvj!.%*ROwungw~ng~:9;Ri^>wtnig;wHRnixDh@|(UZ.x1h@|)!#:2<H|*xHn]#-UX'3Ro)z=iT}6ARns=Bwsn_wpnaRncw]aR(#UXa&Ua*a/=]iPd'#Y&Ro'WnXf{QRm2hNvj]nZd`'T~&1`{|`#9b]{}c:'!#Wl{>@=be}]?cl{{U#:5Abb}Jds#^YaF!a*b4a#a3aPa>&Tb!bH!*a_!Eau?/a&RjY<]gj>6Vz*;:pe~DrZg,QRj1JwNZtX@wihspcJvZ&!VyX9WmOJu|!|N2WmHJvh&!]ht~Bpbcn&T(!#RmQ<s7Nu;padH#X'`+WmJ@>RmKCARhnKup=!)&Wf+:RhqNuPpf9c!#'45pd5AwghpARn(Ls@w!%,)!RmP@Wfe<E|IJva!&WmNg8vsRmLd`*.`#Y'Xa!axRn*]hrA8Rhug5s@rXg8u!RmMd8#X'X*3@rV72smdI*#UY&RmICARho~GsgxVgd)Ta'U-Y&Xa!T#RnEWnA@Wffg1uDRi0hFvK5RnBxGnG&#`%owp)@wsf+bX}Ze-*1!a*^^^Ua|!#a.aq&Ya2!a>.a6!a:aO`aJDtL[y`@Wg#>6Vz12@wzoYRoZNuPRi!NuPRhzg=ucRi,@=b`{Yg=ucRi-ACJvB!&Sh[ebSh]ebi`wUuFRm4Jw2_[y0JvB!.<Ju(!&SoG}6Shd}6<Ju(!&SoH}6She}6Kur@._g5vHRieJvx!{L2G{Kx6gd'T#?Rh82Wi5cZ#X(g1w)Rm5dW-Y(Ta#!a)!#aYa=wnfE=su2>>bU{0j9udv:<svj8uQv-7RgHdE%#^'sq9sp=>Bb_{TJv`!&g/r|snj6v(us5d,#Y(56H}[978H}]Jw5!&g1rushJvB!+j;v{u5?zDhd}6}bj;v{u5?zDhe}6}ce*#`(^^^a[aea!=!a6a*aoXb1a.!aAbL!b>,b'aL!aV@Wf|2Wlg3[y/JwNZt^@3piPw:5pgJunZou3@rsJva&!Vy_g<v~Rm#JvG'!6Vz0=<r{Ju{%!:pj@WfsiXuJu3Rm:JvZ&!WfA~Bph@c4Z&Dtwax5rubx(#:awRk1@d,#Y&RfjRfid1#,Y(@Wfp2Wlrg5s@ryKu[@!,'=]ig9wlk?Rk>g5u-rqJvy'!@9RkQcH(T#=>Ri~@<wkj(Wj(KuZB*!&<7rw@9RkRcH(T#=>Ri}@<wkj)Wj)dg(Ta2Xa9X#`-!a*CARhg@@=I}d9x;c~#X%so=<sj>2@@=aybb}XjWv0Q~EfEj3vLv;<d,#Y(56H}`978H}_dgaPaFa'a/!#a3Y0a_a;a|!1(a7-[yE3[xt;:pJNvZrrg3uJrvJwNZt=@3pIh=rt3rxPw:5pGOu!5rpJvG'!6Vys=<rz@c4Z&Dt(ax5rtJvZ!&~BpH@wsfNg-vaRlNci*U#=<wei<F}a5@Jq.!a*JQ!%@qZ23d(#Y&RjH5]jCk!u7w&u0udARjFd/prq=tyvpaEa(a:.!a1aZ(@@=I}:9wpd%=<sX55w_h}@@=I{t=ay<aU@@=I}T=ay<2@@=I})?C9:9au@9Cb]}DP~=x-fAZ(2Wl1=ay<aU@@=I}>5@d##Y+jTv|vV~EfFj]uNpn~FRfGdgaK!Z2&!a8a-Tb({E!acTbM*!a(DtY[yYd'%Y#sl[y*hHvh>Re5x2c{Z}.j4uCvcawRiMd+#X+_x&d!},<5RkX;2Hzw@x,gavfB-!{CcF&T#Roe;RodwWbBg5urRgaKvHC*_6Vz+<4opieuew&Rmq@d]&Y)X,T#X0Rh}<BqP=4qS9:ReMg/ujReNJw0!/<Jui%!bd{kawwnemRelAxUa?a3#*.&UX(Ya+a/RhvRnQ<o}9Wmtd-#Y&RgSRmw9;Rmxay=Rmyg-vaRmuxEhSrNu,v-voC!%(aR.a(a7+1Ro1>Ro5CE{A9b]{@;5x#eO{:g;urRi+KrNA!%(Ro3>Ro79;Ri_Ku@>{;&!x%gX|{KunA_+g5QRj/g3u5Rj#g>uERj%wio/xRhS&!,!#^1U}wba{8>>@=be}qC@:D5ba{7Ku+A&!}x?ba}t>>@=be}se(aA^^^Uat!b0#{pa+awUazbGa#aLb9bgaWac'a5TbS=Br!d1#`%scp_Jvl!#rT>Re0JvX&!VyN=H{Fcm#U&:pY=ReaJv2&!]h0=]nUJvG'!6Vy|=<r%JrM_=]h2@Wlud'#)U'Wf'b]{i=]h/Jvh!&~BpWg=v]RnMx+ny#'Nu;pVwjnu=]nwxJnx,T#`&Reqwjnt=]nvieu9vrRjLLuYwP(#+!th@wih5pX~Gr'g5v/Rh4KunA'!-CARnP@wwiN:Rm_9x'cvw>!|l=<saKvAA!0&3@q}>w^e1bp#&Re2Re3BDx7gH#T|f5H|eKuZ>!%(:qNAH{]Jv6!+3B2B9=b^{X<5<B92:E{ZLvhwA(a;a%!igQuyRmad+#Y}m@3Rh5d8#X'X*:AqUAHzmaxwbh<aXRnVcF}RT#Nw&cj#U(BWnug/vsRntdka)(a3+.Zb7aYYan1!bVa@Xa}[y^@b[{G=H{+hFu73Rj&Pv#5ReQcK%T#sig1v{Rj'Ku+D#'!t]~Grm~?rkKuMB!01d5#`'Vy.ta3Dtu~Hroc8#'{^45s85AwZbP&!#Rn!wghxWn#KvEA!)&2RlA2RlBx:h|#(T,=]j09Wobz>x]z/@awRoTd+#Y(az]hFhCrm4d,#Y+jTv|Q~EfMj]uNr|~FRfOdCa!Xa9_X#@<plJvf!%b`{(9;Rgwc;.!#2x7cw#T|UDb]|T5Ju={(!=@E{&Jv)&!Ab`{'awJvf!~*>>@=be{#KuY>!+&4Ezyi[ugv&RjIdea+T)#UXa&T-T&a!Rh9auRmW=]kLg5vuRn+g3u4Rn-Ow6ARn,hHus5xNk?#UX(U~)/g8v0RkD~AwkkF?Ri.OuNBwkkA?Ri/d|a2`a*^UYa.!aBTZaTa'Xa;!(!2!-a#b2[yC>6Vyq3[xr2Wi?g1rusVh%s?DtF~<5rbJs;%!DtBfswKtCj[uvuSsEu3RgVx3o:u+wN'*Zt;@3rd~Grh~?rfg8w)Lq)qE&-a%!>bI|`jWv0vV~EfCjTv|vV~Ef@j]uNpn~FRfBcK#T']gWNu7x,k7q4ai(0!hHv8<RhmkMu9vrsBuev/RhlCJvB!,g<v{wchh~@:Rhji[vrv{wchi~@:RhkdS&a5UY#Ta!RgPwwiI5BwciI~@:Rh`x'iJvj'!5]iJPu8Bwch]~@:Rhach)U#h3rp]gLh@t|Ax,hTq3ah!-(~@:Ro0Ou!5RhXj^v(pyw8unRhVd|)`,^UYas!a?/a2Z'a^Ta{Tb7Ta(a#!a,Wf&9sZ3DtAadamov=Bqt3[xig8vsRm~>waiL2b`{QJv*_Ouv2qgj<v]v2BqfdR'X*X#Y-@3qr~Gqv~?p6hHv-]glPup5Lq+q?_%*b_{qF{n9b^{rOu4ARhpKvCD!+&~Bqp:5Dbb}nwoiKl&unuTuBv]v+ueunaXRf0=Jvh!0nKufu8v1w&w7q%w&uHrz:Rgnj5w,uxDJq/(!hNw'5ReCk0s2u3w/w'5ReFd>Za&!*UaA=<wkgsRnSJv^!%Refifw3vyRgOKu_B'!,<]gkiiu:w&Rh<=C@a^<B57@2F{[<B5@aW:=3away9A5aW=<B=C@a^<B57@2F{Ie-#`(^^^bCara.b8aza6!/bZ,!adTbnTbOb+aFaS!aAT9@Wf~2Wli3Dtl2@d,#Y&RfnRfmJwJZtN~GqyJva&!VyMg<v~Rm%iXuJu3Rm9Jv[_=]ih9wlkDRkCd1#`(@Wg>2Wls3cH#T(@<Rj*=>Ri|b~'#23s9h<~El.d'#Y&Dtxi^rzvdRl#d*#U%(o|B2s`hJwSaxRmDKv4B&!1:Rmdd5#`'Vx}to~Hq{x'f1v3(!BA5ba|bJv_&!Wfug1v]ReIdO+U/Y#&G}-8wze=Rh{g1v]ReHg/uQRf/by#)ibQwERl/cH#T(@<Rj+=>Ri{cNu+vlax-!(#a0qa9<Rii2;;bU{H;x<i=&X#Rk`<4wwi=C9H~8xAI(Y#<azRi@45wXI<B9;5bb~7dL(X#Xa(+!aL6Vy{g5QqOau:5au2@ay547EzbxOcU(UX-T#Ta#:Cbb|A?wjh/b_|SOw6ARgtihr}u7Rhy<d1#T)X1@@=I|~=ay<2@@=aybb}Sj3vLv;<d,#Y(56H}A978H}@dGpvs@uAu`vcw9*!aFa+ai%(b!aXa8.a?a[ozWey=sU2@G}Nch&U#Rf_WexKu+D#'!t:~Gr`~?r^j]uNr|~FRg*j^psurwJt|RmcKv)@&!)7Rkv~Br[@wxfO:Rl3co#U'6Rezj_q#vIuavjRltwzeyh@vr5JqD0!>aY?C9:9au@9Cb]}9cl#U*5;5<H||jbuus1ucv&Rfvg1v~d/pppzqFr^a--a~!aMat1(hFv;Wiz@@=Izoj5uuv-7Rix~Cw`fk2WlVcZ#X,k)u3vWs@u2]ktg;wEx'fBq(_2Wg/jTv|vV~EfoJv]!15x'hzqG!(P~EfU~CRl_j6v(us5x4i-#T(2WmZ?C2F|d>Kq<aj1!*jTqIsBv=Wl`~Cw`fi2WlWj`v0u*~>RlR=c>Z,k#u3vWs@u2]kr<c1Z+jTqIsBv=Wla~Cw`fm2WlXdmb3!a{(arZa`bkTa%TbQTa-a9+c'!aM!/[yL=Bqug.w'RifhFvyDRj.g>vgwyk^9]k^Jv3_@WfbAARkhJw2_[x|JvB_wkoIRoKwkoJRoLd'(Y#<]gm=<9<H|yd'%_X#skDtb3awwqkgNulRkgdB#^',9:p'hJwSaxRmEBwVb8@4=H|qLu+w50&!)@3qs~?pU>Awwn;;Rn=c:Z'ARn<=<qwKvC@!/&~BqqJv6!&]eVb^z^xRge'/a%+^`#Sge}6<4Rn3=]n0Pw2>Rn8Jw0!&>Rn:>Rn6cY#a7+!a&=<wkaNw~h3z_c5Z{=wjh#=]nLKv^D!&)Vyz=bW|swYb<WetcG#T(2wxa@qVx@gD#Y&b^|V5JwG&!5bb|pg/w&RgD@x=kHs=uAvn!a%%/'+RmSRh694Ro`g-vaRmRhHv-]mlxCcS#`&ba~.5cD#Ta)P~=d,#Y(56H{>978H{Dd_#{2^Y%_+qbbb{6g3sERhsbU{?dfa.,`a(Xa<!aiX#(55RiG54RiHcI#T'WiU3RiVNvdwtfcRlKNvdd,#Y&RlHRlExQgf.1*^T'X#Sgf}6Wn4=]hfPrk>Rn7Jw0!&>Rn5>Rn9Lunw?&a2!,5<oq@@wqfdRlJj5Q~=d,#Y(~ARfcOuN]fdDKw;ay(}i!547E}j?cI#T(@5bV}iCbV}hdv(^^Tb?a40,b##Tbo!a*bR!a<b|a/!aKai!aU[yK=]o^g:v>ReGJwPZtK<7Rh+h<~El,Pv#5ReR@awwxjCg,ulRjDJv6&!]j!z?aQeeg>w=Sh<eeJw;!&axEzOg,Qosc!#*:wkeJ]eJ>x'h-u(!%Ro.w~h.zPdNZ(X,Ya![x{;9ReY;wkgxRiF:x?ap#Y&RmUg<s2Rkod]+UY0TZ'!a&A9sw<=bczLNvuw{gqzNhJwSaxRmCKuLay!#&s_Rf-55b^{uJvZa!!c%#(55Ri654wmiu5RiuawLu,vp!+}^%b_}Y9;wkgxba}o>A9:=b^}zKuh=a''!3awRk3c*'!#aHRk6c+Z&Rk5Rk4Jv)&!awRjSawd9*`#0?C2@EzMj8u<uJ5RmbjQrquJu3x,k>uq@_+=ayb^|W~ARkEOuN]k@7dhzV^X/X&a-#zRzSb`zXcJzTT#2WkVKvDBzW!%FzY9;5bbzWjQrquJu3Jw3%!b`zU=ayb^zQd:#X(T-a!6Vyywxh}=b]{Jg=u1RiAdGp~qHtzv!w(wA+a+a;<!aJaYai'anasb(=azRmV:Cbb{MLq2vb!%')RjuRjrRjtRjqx3jnqCw3!%')Rk(Rk+Rk&Rk)Lq2vb!%')Rj{RjxRjzRjwLq2vb!%')RjsRjpRjfRjex3jcqCw3!%')Rk'Rk*RjkRjl9<CbbzfOu4ARhxLq2vb!%')RjyRjvRjhRjgx=joq*uKvb!%')+-Rk.Rk%Rj~Rk-Rk#Rj}x=jdq*uKvb!%')+-Rk,Rk!Rj|RjmRjjRjidAq&qKs@uAv8Aa.'*-a@a&0!aM@a5[y73Dsy3Ds|3Dt):wxgI2sHJwJZt.~Gqxwsf0ikrzt}Rl0Jvy_[xj~HqzKv_A|D!&WfP8axRoVcf,U#k(v]v+ueunaXRf1Ju}'!g8u#Ri=jQw!sCunLprq>!,')~<5qeGzq9F{W=c##%s5au:5aU3CBE|;d4#X(D!a&6Vygx(b;#(=]ed?C2F{N<capoq2r[a&!aPa9,'Pw;5s:@@=I|,55w_h|@@=IzcP~=x'fCqB_2Wl2>aU@@=I|1OuNBc1Z+jTqIsBv=Wlc~Cw`fl2WlZ~AcTa%!Z+jTqIsBv=Wlb~Cw`fh2WlYk+uNqJsBv=WlSg,u3dca3#UXaMYa)TaB-=cM|7T#<bI}l5@B932:aV2G{BOuNBJq:|M!5Ezt=<B=C@a^<B57@2F{v>cB{/T#=ay<bI{3Jv6!a.6BKq0ah&+!5E}HP~Ef{978BaU@@=Iza<7d#.Y#978BaU@@=IzH~AJq0!(@@=IzG978BaU@@=IzFe,aU*Y&^^^bvJb,b:bFad!a,c2Ta>aL.bo6!a#CbTa'T#Re{2Wlh2@G{yg6t~Ro_NvdRfticuRQRllJv3&!x&c|zs@Jw3!%RflwpfkRlpKuL;%(!Re<@G|C2GzdhIvuBwgjAg-u0RjAKQB%!(GzZ@G|5NuuRl7d='T+Y#Vy[g<v~Rm!==G|>JvA!)@wma=]m1ifuaw&RmnLs@vT'!|/+[y,g:v>ReTJw1!#qX=x!eC{bLu+wT&)ZtZauq_~Graci&U#F|89:r_Lupvq!.)&2RlG8RfaC=x!eF{_h?rpWlmd&'!#X|&]k::xJey#`'T|+<E|&2@H|%dE#(^,g;u.RiEg6vjRiC9xCkA{O|zY#g=ucRmXKs0@!&*@G|m@awRknJuh!,3d(}gY}eJvj!%Rm):Jw3!%Rm+Rm-Ls0w(&!a(a#@b[|6cZ#X'7RkxWgAOu4ARn'dH'U#Y*Vz-Wm'CARm}d]*#a%^a*T'aK!a<9bV{PC=p*Jw4!&SgxcbB5r]idw(wBRmF7xFkt#&`(Rm/Rm8E|!JuY_9:Rl5=wrgr2:bbxd@xXfB(a*#T+!.X0X1Ta/a'T&RlDRfL>RlyARl9b[z[>RfZ:RlL:RfRwlg/ARl;9;RlxKv,A/!%7s69<74=BA5ba{-8Bde#`a<XaKYa1,a'P~=wxfB2bZ}}?C972@@=I}r8@55B9;5bb}G978B2@@=aybb}3j3vLv;<Jw3&!>Rfk=ayb^}4~Ad1#`*@@=aybb{w2@>==<bbz]dx+UY#^UaF!a9!bB'Ya1.!ajXa#%olRhD[y=3Dt#Ov5BrHKuMB%!(Rf^Wep~HrJwkiQjKr|~FRg)Ku+D#'!t5~GrF~?rDdV)UY,Z/_7RkuG{<~BrBg,rlsO:235B@bX}|d?a1!#`(6Vyn5@d##Y+jTv|vV~EfIj]uNpn~FRfH7Lq2vb1!a9-978BaU@@=Iz9978BbU}#~AJq0!(@@=Iz8978BaU@@=Iz7~AJQ|}!978BbU}!JvkaK!AdUa21-U#`a+(g/vsRn~Ou!5RPj:rmu9WhOjXuvvNr}:RhAj^v(pyw8unRn[kPr}p|u7vwv]RiSBd;pppzq@qHQa?(b.!a.a`@.|xa(hFv;Wiyj5uuv-7Riw~Cw`fg2WlU978BbU|wOuNBJqG!(P~EfD~CRlQcZ#X,k)u3vWs@u2]ksg;wEx'f@q1_2Wg.j]uNpn~FRfqJv]!15x'h{qG!(@@=IzK~CRl^j6v(us5x4i,#T(2WmY?C2F{1>Kq<aj1!*jTqIsBv=Wld~Cw`fj2Wl[j`v0u*~>RlT=c>Z,k#u3vWs@u2]kq<c1Z+jTqIsBv=Wle~Cw`fn2Wl]dn1#c(a(b^a2!b/bAT(bj!aDa7bu,a_a{c0!2T0g:v>ReD2@G{42@G{5~DpM~<5rc=Bx6i>{RT#RnI@zCx]y]z:2Jv[!zr5Awyk]9]k]dD(Y+X#6Vz.g=wKtgwhaCwgmTWj2Lu,w%_+/[y-B;b^xeg3u3Rj-2@bX{*KrJ<!+'@Wg(g?QRlC@Jv`!%b[zIwsfII}8JQ_@w|kW|=Jv(%!AqcOuNBJvEzh!bYzjLs@wP#(0!oy@>RkdJwMZtc3Dtd@BcG#T'9bWxg2@2Fznd*#Y+;2x'c}w<zizixNgwa#Z'U+!/!a'!a+w~g~z6wcn{Rn}wcnzRn|5Rh%=]nJg5vuRmvNvdRlvcprJu}w*az*a#!%.a.'Bot9qT]kj@Wg'ay2Gzv@Jv`!%b[zEwsfHI}1;ck#Ux`<Cbbx_Lu+w!a&0*!wko*wwo,So,}6Juqxf!E}PigQuyRm`d3(`#8>Rn%:A5B;bZ~%KvhCa!a2!x>k7#Uxb@b{#xaRk7Jw0!)>wwhlShl}6>wwhmShm}6CJvB!.x'hhvj{!!5Bwkhhbaz}x'hivjz~!5Bwkhibaz|xEhTrNu,v-vpD!a%&/)a3a.,%Ro2t[CE{)@3re9b]{%wjo09:rgc:Z&Ro6=<riifuaw&RmoKrNA!%(Ro4>Ro89;Ri`dSaL'UYzxZb)7Rka3xRhT&!,!#^1U}vbaz{>>@=be}yC@:D5bazzKu+A&!}{?ba}y>>@=be}wxBh[t`u~vJvr!%a!a()a,a0a4RoC=]o;Ju(!%RoGRhdwjh`=]oAg>w#Ro?g5vuRo=NvdRl|Ku]C.!&;RoEJvB!%RoORoMBx'h[v+_?w~h`}~5?w~hd~!xKh]oiptu-utv.vp!#%&a30a@a'a+(a/aOp(o~p!RoDJu(!%RoHRhewjha=]oBNvdRl}g>w#Ro@g5vuRo>c[#X']o<CauRoRAd-#Y':RkpauRoQKu]C.!&;RoFJvB!%RoNRoPBx'h]v+_?w~ha}t5?w~he}ue!/UbhYacXaW^Tc&a;b:a-c/#b&aja1(!cL+!bKbt!bmcRc9aIc?8[yW3Dtt94Rg`Jv}!&SiRMzBhEebShEMNuPRe>x7gL#TzuwjirRipc<Z&>on;>z=h-MSh.Mwqczx'a7vj&!>Re4@=ResJt__NuPRi*NuPRi)j]uNr|~FRfzKrJ>_+@Wfy@Wf]2WocKrJ<!+'@Wg%g/QRl@@Jv`!&awRl<wsfFIzgLu(w*!.*&ShBMwvhIRhI9;RhNx1hK'!#Sn]Mx1hK~0!#:2<H~7cNu+w7D*'1ZtW>Rn1~?rOc:Z&Rn2=<rQ<7wjh&=BSnLMc]#X(6Vz)w[b=a!U#9wzgMc3#&(RgMRitRis<x,gKt`ax!&+SioM=BSilMc3#&(RgKRinRimKurB,!&SiQMzBhDebShDM6BJQ!(P~Efx978B2@@=I}WLrJw!!,a*&@G}O@9wkibRid@@x'fKwC!&SlDMSfLMjUv~Q~EfKKv3@a+!(hFv-]mpx/hYZ(C5RiWz<o/MwkhY?So/M@x,gbvfB*&!SgEM:SoeeehFu3:Rgbda(,^TZa)X/7Sg[eb:2RgI~BrMC@wgkc:wwkcRerx3h(uUvK!&*,SnOM4Sh*MArRg;wHRh(x=h;rJvPwI!a4',a'0@Wg&=BSh/Mg>w=Rh=g3w*wwgGRgGcW(X#;Sg}M2Gzk@Jv`!&awRl=wsfGIz`dKZ*T'Y-:RhR7RhQg5u-p`j6v(us5d,#Y+~Awkia?RicOuNBwkibba}Ld6p~tyu_vbAa'a+!a/'a3aEa8a!>Sh,ebJv{!&Sh@ebSaReb9;SgwebNuPRi(NvdRl)NuPRi'hHu^<Rm^Jvv_@Wl(g;u1Si/ebKu'B&!*Sh?eb@Wl'z@aPeb95Si.ebcpputyvjB)!,&a+0a%ShAMWeK@G}C@WfJ9;RhMwvhH9w{ia}ix,hJvRA1(!zAn[MRhHx1hJ~*!#hFv(BSn[MBJQ!(@@=I~'978B2@@=I}2db.Ua<'X}+T#a0XaG2G}E;wkg|wuh!Rh!x,hZu,@)!&So0MVy)C5RiXACJvB!&5RiY5RiZg8w)cG}*T#2@bU}=KsA>(!a.3wkhZba~(x,h^u(A!&(SoCMRhb5Bz=h[eb?w~hb~6x,h_u(A!&(SoDMRhc5Bz=h]eb?w~hc~6e)aA1T#T,^^^c-bMb&blcPaP(a/!0!bA=b5c@a(!bfbrc#2afwmhARnjwchORnp2Wlf3DtsNvdRl-2@wpa<]m0bx(#:awRk2@Jw3!%RfhwpfgRlnKQB%!(G{V@G|'NuuRl6d='T+Y#VyUg<v~Rl~==G|<Jv+'!aYShC}6@B<5?ba~8@Jw3'!g2QRljhLrpWlOd+#Y'g.w'rIg>w*wgj@g-u0Rj@Lu+wT&)ZtUauq]~GrGci&U#F|39:rELrNvj!.%*RhCwunfw~nf~:9;Ri]>wtnhg;wHRnhx3hDs@v~!/+'@Wfr@9RkSNu&Rlo=@<5GzoKs0@_+@Wl+@awRkmJuh!-3d(}pY#qWJvj!%Rm(:Jw3!%Rm,Rm*de&!1U-U#`)Re;@G|.@9Ri82@wjfvRlq=@<5GzpLvOvr!).&2RlF8Rf`C=x!eE{.Jw3_g2QRlkhLrpWlPde(!#U{s,UXa*Ta'[y'g:v>ReS;x0PZ&RnlRnn~HrKJw1}f!=x!eB|2w]aP(#Xa&a*Ta.Ua2a7=]iOd'#Y&Ro&WnWg;u.RiDg6vjRiBNvdRlzhNvj]nYJuW_2Wm3x)kFze{9d])!a.!,Y01!#&aC!a3RndC=ox~BrC@2b^{pg,rlse7x'ksuq!%Rm.E{xidw(wBRmGx9o+)X#wwo-So-}69:Rl4@xSf@a#XZ'X)X,Ta(/ARl8b[xc>RfY:RlI:RfQwlg.ARl:9;Rlwdn'#^XafaQa1X1TaHTa)@b[{zcZ#X'7RkwWg@Ou4ARn&x)kG#{,g7u/RkGdH'U#Y*Vz'Wm&CARm|bx#(A]gUbUzJj9Q~=d,#Y(56H}l978H{U7d,0#U*2>ABb_xZ978BbU{e~AJQ{g!978BbU{hxMh?ad{oUYZ.x1h?{l!#:2<H{mx3n[t{vl!,&a%3Ro(z=iS}6ARnr=Bwsn^wvn`Rnbd`*T}B0!#^X'BG{c9b]{a>>@=be}F?JvS!&BG{d7BG}(Bde#`a1X,Ya@!a'P~=wxf@2bZ}I56B2@@=aybb}08@55B9;5bb}<j3vLv;<Jw3&!>Rfg=ayb^}&OuNBKuLA!)a!P~=x#fD{f2@>==<bbzl?C972@@=Ix^d6rSu,v7w*C(0a)a6#B+a%!sQ[y?3Dt%3[xn~<5rLOu!5p@Ku+D#'!t7~GrP~?rNKvlaya7'!h+v-5qMg=t|cd,U#5AAaa5Abb{S@52B5@a[@52B5Gx[iXueu;d<#`a(!/549C;ag>23ExY5@Dah89b^~689Jv)!~2b[~1Lv'w(%*!a#bX|aPrmawRe]keu7uhv-q6rxu,q`xTo]/a5aU!bNaDXbi!b-!ao!b<bwA!#5@B932:aV2G|:d-)Y#hJrL>RhG<7@C5<H|_=Cau:5aj5@B932:bJ|ng>vIbs)#?C2F|9jPv0w.vISh-MKvUaz(.!9ABbb|[5;5<H|Eg>unwfh;9:4E|YjQsBt|vjx'hYq3!(?C2F|J:2<BaY?C2F|GOu!5x,g|p{ah!-(?C2F|c9:4E|OjXuvvNr}:Rh&i[w*t|cd+U#jJvsu)vsSn~Mkfrmu9p}u7vwv]So!McW#Xa!ax5@A5aY:5;5<H|>kJv~vYrquJu3x4ib#T)2@SmZM?C2F|Bj:rmu9@xPhI(a*a#U#`a3-5Abb|L~@:RhK9:4E|0@52B5G|#C::aY?C2F|-:2<BaY?C2F|.5Jvk!a)javYrquJu3x4ia#T)2@SmYM?C2F|HAxPhH(!a#U#`a*-5Abb|4~@:RhJ9:4E|R@52B5G|F:2<BaY?C2F|Sc^#Xa2j=Qq5CJvB!-g<v{z;hhM?C2F|Zi[vrv{z;hiM?C2F|XKsA>!a)-g<v{z;h[eb?C2F|]i[vrv{z;h]eb?C2F|^iZu.vix,hZq3ah!.(?C2F|QOu!5ShXM:2<BaY?C2F|P", 13494, 2713, 49, 25, 61);

// node_modules/entities/dist/generated/decode-data-xml.js
var xmlDecodeTree = /* @__PURE__ */ new Uint16Array([
  512,
  26465,
  29036,
  7,
  0,
  2,
  4,
  116,
  24638,
  116,
  24636,
  8693,
  29807,
  24610,
  621,
  1,
  0,
  0,
  3,
  112,
  24614,
  111,
  115,
  24615
]);

// node_modules/entities/dist/internal/bin-trie-flags.js
var BinTrieFlags;
(function(BinTrieFlags2) {
  BinTrieFlags2[BinTrieFlags2["VALUE_LENGTH"] = 49152] = "VALUE_LENGTH";
  BinTrieFlags2[BinTrieFlags2["FLAG13"] = 8192] = "FLAG13";
  BinTrieFlags2[BinTrieFlags2["BRANCH_LENGTH"] = 8064] = "BRANCH_LENGTH";
  BinTrieFlags2[BinTrieFlags2["JUMP_TABLE"] = 127] = "JUMP_TABLE";
  BinTrieFlags2[BinTrieFlags2["VALUE_MASK"] = 8191] = "VALUE_MASK";
})(BinTrieFlags || (BinTrieFlags = {}));

// node_modules/entities/dist/decode.js
var CharCodes;
(function(CharCodes3) {
  CharCodes3[CharCodes3["AMP"] = 38] = "AMP";
  CharCodes3[CharCodes3["NUM"] = 35] = "NUM";
  CharCodes3[CharCodes3["SEMI"] = 59] = "SEMI";
  CharCodes3[CharCodes3["EQUALS"] = 61] = "EQUALS";
  CharCodes3[CharCodes3["ZERO"] = 48] = "ZERO";
  CharCodes3[CharCodes3["NINE"] = 57] = "NINE";
  CharCodes3[CharCodes3["LOWER_A"] = 97] = "LOWER_A";
  CharCodes3[CharCodes3["LOWER_X"] = 120] = "LOWER_X";
})(CharCodes || (CharCodes = {}));
var TO_LOWER_BIT = 32;
function isNumber(code) {
  return code - CharCodes.ZERO >>> 0 <= 9;
}
function isHexadecimalCharacter(code) {
  return (code | TO_LOWER_BIT) - CharCodes.LOWER_A >>> 0 <= 5;
}
function isAlpha(code) {
  return (code | TO_LOWER_BIT) - CharCodes.LOWER_A >>> 0 <= 25;
}
function isEntityInAttributeInvalidEnd(code) {
  return code === CharCodes.EQUALS || isAlpha(code) || isNumber(code);
}
var EntityDecoderState;
(function(EntityDecoderState2) {
  EntityDecoderState2[EntityDecoderState2["EntityStart"] = 0] = "EntityStart";
  EntityDecoderState2[EntityDecoderState2["NumericStart"] = 1] = "NumericStart";
  EntityDecoderState2[EntityDecoderState2["NumericDecimal"] = 2] = "NumericDecimal";
  EntityDecoderState2[EntityDecoderState2["NumericHex"] = 3] = "NumericHex";
  EntityDecoderState2[EntityDecoderState2["NamedEntity"] = 4] = "NamedEntity";
})(EntityDecoderState || (EntityDecoderState = {}));
var DecodingMode;
(function(DecodingMode3) {
  DecodingMode3[DecodingMode3["Legacy"] = 0] = "Legacy";
  DecodingMode3[DecodingMode3["Strict"] = 1] = "Strict";
  DecodingMode3[DecodingMode3["Attribute"] = 2] = "Attribute";
})(DecodingMode || (DecodingMode = {}));
var EntityDecoder = class {
  decodeTree;
  emitCodePoint;
  errors;
  /** The current state of the decoder. */
  state = EntityDecoderState.EntityStart;
  /** Characters that were consumed while parsing an entity. */
  consumed = 1;
  /**
   * The result of the entity.
   *
   * For named entities: the trie index of the best legacy match so far
   * (0 = none). For numeric entities: the accumulated code point.
   */
  result = 0;
  /** The current index in the decode tree. */
  treeIndex = 0;
  /**
   * Characters consumed since the last recorded legacy match, plus one.
   * Invariant at the top of the `stateNamedEntity` loop: `excess` equals
   * the number of unrecorded consumed characters + 1.
   */
  // biome-ignore lint/correctness/noUnusedPrivateClassMembers: False positive (read via destructuring)
  excess = 1;
  /** The mode in which the decoder is operating. */
  decodeMode = DecodingMode.Strict;
  /** The number of characters that have been consumed in the current run. */
  // biome-ignore lint/correctness/noUnusedPrivateClassMembers: False positive
  runConsumed = 0;
  constructor(decodeTree, emitCodePoint, errors) {
    this.decodeTree = decodeTree;
    this.emitCodePoint = emitCodePoint;
    this.errors = errors;
  }
  /**
   * Resets the instance to make it reusable.
   * @param decodeMode Entity decoding mode to use.
   */
  startEntity(decodeMode) {
    this.decodeMode = decodeMode;
    this.state = EntityDecoderState.EntityStart;
    this.result = 0;
    this.treeIndex = 0;
    this.excess = 1;
    this.consumed = 1;
    this.runConsumed = 0;
  }
  /**
   * Write an entity to the decoder. This can be called multiple times with partial entities.
   * If the entity is incomplete, the decoder will return -1.
   *
   * Mirrors the non-streaming `decodeWithTrie`, but with the ability to stop decoding if the
   * entity is incomplete, and resume when the next string is written.
   * @param input The string containing the entity (or a continuation of the entity).
   * @param offset The offset at which the entity begins. Should be 0 if this is not the first call.
   * @returns The number of characters that were consumed, or -1 if the entity is incomplete.
   */
  write(input, offset) {
    switch (this.state) {
      case EntityDecoderState.EntityStart: {
        if (input.charCodeAt(offset) === CharCodes.NUM) {
          this.state = EntityDecoderState.NumericStart;
          this.consumed += 1;
          return this.stateNumericStart(input, offset + 1);
        }
        this.state = EntityDecoderState.NamedEntity;
        return this.stateNamedEntity(input, offset);
      }
      case EntityDecoderState.NumericStart: {
        return this.stateNumericStart(input, offset);
      }
      case EntityDecoderState.NumericDecimal: {
        return this.stateNumericDecimal(input, offset);
      }
      case EntityDecoderState.NumericHex: {
        return this.stateNumericHex(input, offset);
      }
      default: {
        return this.stateNamedEntity(input, offset);
      }
    }
  }
  /**
   * Switches between the numeric decimal and hexadecimal states.
   *
   * Equivalent to the `Numeric character reference state` in the HTML spec.
   * @param input The string containing the entity (or a continuation of the entity).
   * @param offset The current offset.
   * @returns The number of characters that were consumed, or -1 if the entity is incomplete.
   */
  // eslint-disable-next-line unicorn/consistent-class-member-order
  stateNumericStart(input, offset) {
    if (offset >= input.length) {
      return -1;
    }
    if ((input.charCodeAt(offset) | TO_LOWER_BIT) === CharCodes.LOWER_X) {
      this.state = EntityDecoderState.NumericHex;
      this.consumed += 1;
      return this.stateNumericHex(input, offset + 1);
    }
    this.state = EntityDecoderState.NumericDecimal;
    return this.stateNumericDecimal(input, offset);
  }
  /**
   * Parses a hexadecimal numeric entity.
   *
   * Equivalent to the `Hexademical character reference state` in the HTML
   * spec. Digit parsing matches the hex loop in `parseNumericEntity`.
   * The accumulated value is preserved for numeric validation callbacks.
   * @param input The string containing the entity (or a continuation of the entity).
   * @param offset The current offset.
   * @returns The number of characters that were consumed, or -1 if the entity is incomplete.
   */
  stateNumericHex(input, offset) {
    const inputLength = input.length;
    let { result } = this;
    let { consumed } = this;
    while (offset < inputLength) {
      const char = input.charCodeAt(offset);
      if (isNumber(char) || isHexadecimalCharacter(char)) {
        const digit = char <= CharCodes.NINE ? char - CharCodes.ZERO : (char | TO_LOWER_BIT) - CharCodes.LOWER_A + 10;
        result = result * 16 + digit;
        consumed += 1;
        offset += 1;
      } else {
        this.result = result;
        this.consumed = consumed;
        return this.emitNumericEntity(char, 3);
      }
    }
    this.result = result;
    this.consumed = consumed;
    return -1;
  }
  /**
   * Parses a decimal numeric entity.
   *
   * Equivalent to the `Decimal character reference state` in the HTML
   * spec. Digit parsing matches the decimal loop in `parseNumericEntity`.
   * The accumulated value is preserved for numeric validation callbacks.
   * @param input The string containing the entity (or a continuation of the entity).
   * @param offset The current offset.
   * @returns The number of characters that were consumed, or -1 if the entity is incomplete.
   */
  stateNumericDecimal(input, offset) {
    const inputLength = input.length;
    let { result } = this;
    let { consumed } = this;
    while (offset < inputLength) {
      const digit = input.charCodeAt(offset) - CharCodes.ZERO;
      if (digit >>> 0 > 9) {
        this.result = result;
        this.consumed = consumed;
        return this.emitNumericEntity(digit + CharCodes.ZERO, 2);
      }
      result = result * 10 + digit;
      consumed += 1;
      offset += 1;
    }
    this.result = result;
    this.consumed = consumed;
    return -1;
  }
  /**
   * Validate and emit a numeric entity.
   *
   * Implements the logic from the `Hexademical character reference start
   * state` and `Numeric character reference end state` in the HTML spec.
   * @param lastCp The last code point of the entity. Used to see if the
   *               entity was terminated with a semicolon.
   * @param expectedLength The minimum number of characters that should be
   *                       consumed. Used to validate that at least one digit
   *                       was consumed.
   * @returns The number of characters that were consumed.
   */
  emitNumericEntity(lastCp, expectedLength) {
    if (this.consumed <= expectedLength) {
      this.errors?.absenceOfDigitsInNumericCharacterReference(this.consumed);
      return 0;
    }
    if (lastCp === CharCodes.SEMI) {
      this.consumed += 1;
    } else if (this.decodeMode === DecodingMode.Strict) {
      return 0;
    }
    this.emitCodePoint((this.decodeTree === xmlDecodeTree ? replaceCodePointXML : replaceCodePoint)(this.result), this.consumed);
    if (this.errors) {
      if (lastCp !== CharCodes.SEMI) {
        this.errors.missingSemicolonAfterCharacterReference();
      }
      this.errors.validateNumericCharacterReference(this.result);
    }
    return this.consumed;
  }
  /**
   * Flush locally-tracked walk state back to the fields, then emit the
   * recorded legacy match or reject (cold path — at most once per
   * entity). Called after failed navigation (leaf node, branch miss, or
   * compact-run mismatch). In attribute mode, reject if no legacy was
   * recorded at the current node, if we descended past it, or if the
   * pending input character is an invalid attribute terminator.
   * @param consumed Locally-tracked consumed count.
   * @param excess Locally-tracked excess count.
   * @param char Pending input character (may be the mismatching char).
   * @param valueLength Value length at the current trie node.
   */
  flushAndEmitLegacyOrReject(consumed, excess, char, valueLength) {
    this.consumed = consumed;
    this.excess = excess;
    return this.result === 0 || this.decodeMode === DecodingMode.Attribute && (valueLength === 0 || excess > 1 || isEntityInAttributeInvalidEnd(char)) ? 0 : this.emitNotTerminatedNamedEntity();
  }
  /**
   * Parses a named entity.
   *
   * Equivalent to the `Named character reference state` in the HTML spec.
   * @param input The string containing the entity (or a continuation of the entity).
   * @param offset The current offset.
   * @returns The number of characters that were consumed, or -1 if the entity is incomplete.
   */
  stateNamedEntity(input, offset) {
    const { decodeTree } = this;
    const inputLength = input.length;
    const isStrict = this.decodeMode === DecodingMode.Strict;
    let { treeIndex } = this;
    let { excess } = this;
    let { consumed } = this;
    let current = decodeTree[treeIndex];
    while (offset < inputLength) {
      while ((current & (BinTrieFlags.VALUE_LENGTH | BinTrieFlags.FLAG13)) === 0 && (current & BinTrieFlags.JUMP_TABLE) !== 0) {
        const char2 = input.charCodeAt(offset);
        const jumpOffset = current & BinTrieFlags.JUMP_TABLE;
        const branchCount = (current & BinTrieFlags.BRANCH_LENGTH) >> 7;
        if (branchCount === 0) {
          if (char2 !== jumpOffset) {
            return this.flushAndEmitLegacyOrReject(consumed, excess, char2, 0);
          }
          treeIndex += 1;
        } else {
          const slot = char2 - jumpOffset;
          if (slot >>> 0 >= branchCount) {
            return this.flushAndEmitLegacyOrReject(consumed, excess, char2, 0);
          }
          const stored = decodeTree[treeIndex + 1 + slot];
          if (stored === 0) {
            return this.flushAndEmitLegacyOrReject(consumed, excess, char2, 0);
          }
          treeIndex = treeIndex + branchCount + stored & 65535;
        }
        current = decodeTree[treeIndex];
        offset += 1;
        excess += 1;
        if (offset >= inputLength)
          break;
      }
      if (offset >= inputLength)
        break;
      if ((current & (BinTrieFlags.VALUE_LENGTH | BinTrieFlags.FLAG13)) === BinTrieFlags.FLAG13) {
        const runLength = (current & BinTrieFlags.BRANCH_LENGTH) >> 7;
        let { runConsumed } = this;
        if (runConsumed === 0) {
          const char2 = input.charCodeAt(offset);
          if (char2 !== (current & BinTrieFlags.JUMP_TABLE)) {
            return this.flushAndEmitLegacyOrReject(consumed, excess, char2, 0);
          }
          offset += 1;
          excess += 1;
          runConsumed = 1;
        }
        while (runConsumed < runLength) {
          if (offset >= inputLength) {
            this.treeIndex = treeIndex;
            this.excess = excess;
            this.consumed = consumed;
            this.runConsumed = runConsumed;
            return -1;
          }
          const charIndexInPacked = runConsumed - 1;
          const packedWord = decodeTree[treeIndex + 1 + (charIndexInPacked >> 1)];
          const expectedChar = packedWord >> ((charIndexInPacked & 1) << 3) & 255;
          const char2 = input.charCodeAt(offset);
          if (char2 !== expectedChar) {
            this.runConsumed = 0;
            return this.flushAndEmitLegacyOrReject(consumed, excess, char2, 0);
          }
          offset += 1;
          excess += 1;
          runConsumed += 1;
        }
        this.runConsumed = 0;
        treeIndex += 1 + (runLength >> 1);
        current = decodeTree[treeIndex];
        continue;
      }
      const valueLength = current >>> 14;
      const char = input.charCodeAt(offset);
      if (valueLength !== 0) {
        if (!isStrict && (current & BinTrieFlags.FLAG13) === 0) {
          this.result = treeIndex;
          consumed += excess - 1;
          excess = 1;
        }
        if (char === CharCodes.SEMI) {
          return this.emitNamedEntityData(treeIndex, valueLength, consumed + excess);
        }
        if (valueLength === 1) {
          return this.flushAndEmitLegacyOrReject(consumed, excess, char, valueLength);
        }
      }
      const next = determineBranch(decodeTree, current, treeIndex + (valueLength || 1), char);
      if (next < 0) {
        return this.flushAndEmitLegacyOrReject(consumed, excess, char, valueLength);
      }
      treeIndex = next;
      current = decodeTree[treeIndex];
      offset += 1;
      excess += 1;
    }
    if (!isStrict && current >>> 14 !== 0 && (current & BinTrieFlags.FLAG13) === 0) {
      this.result = treeIndex;
      consumed += excess - 1;
      excess = 1;
    }
    this.treeIndex = treeIndex;
    this.excess = excess;
    this.consumed = consumed;
    return -1;
  }
  /**
   * Emit a named entity that was not terminated with a semicolon.
   * @returns The number of characters consumed.
   */
  emitNotTerminatedNamedEntity() {
    const { result, decodeTree } = this;
    const valueLength = decodeTree[result] >>> 14;
    this.emitNamedEntityData(result, valueLength, this.consumed);
    this.errors?.missingSemicolonAfterCharacterReference();
    return this.consumed;
  }
  /**
   * Emit a named entity.
   * @param result The index of the entity in the decode tree.
   * @param valueLength Encoded value length (header plus any value words).
   * @param consumed The number of characters consumed.
   * @returns The number of characters consumed.
   */
  emitNamedEntityData(result, valueLength, consumed) {
    const { decodeTree } = this;
    this.emitCodePoint(valueLength === 1 ? decodeTree[result] & BinTrieFlags.VALUE_MASK : decodeTree[result + 1], consumed);
    if (valueLength === 3) {
      this.emitCodePoint(decodeTree[result + 2], consumed);
    }
    return consumed;
  }
  /**
   * Signal to the parser that the end of the input was reached.
   *
   * Remaining data will be emitted and relevant errors will be produced.
   * @returns The number of characters consumed.
   */
  end() {
    switch (this.state) {
      case EntityDecoderState.NamedEntity: {
        return this.result !== 0 && (this.decodeMode !== DecodingMode.Attribute || this.result === this.treeIndex) ? this.emitNotTerminatedNamedEntity() : 0;
      }
      // Otherwise, emit a numeric entity if we have one.
      case EntityDecoderState.NumericDecimal: {
        return this.emitNumericEntity(0, 2);
      }
      case EntityDecoderState.NumericHex: {
        return this.emitNumericEntity(0, 3);
      }
      case EntityDecoderState.NumericStart: {
        this.errors?.absenceOfDigitsInNumericCharacterReference(this.consumed);
        return 0;
      }
      default: {
        return 0;
      }
    }
  }
};
function determineBranch(decodeTree, current, nodeIndex, char) {
  const branchCount = (current & BinTrieFlags.BRANCH_LENGTH) >> 7;
  const jumpOffset = current & BinTrieFlags.JUMP_TABLE;
  if (jumpOffset) {
    if (branchCount === 0) {
      return char === jumpOffset ? nodeIndex : -1;
    }
    const slot = char - jumpOffset;
    if (slot >>> 0 >= branchCount)
      return -1;
    const stored = decodeTree[nodeIndex + slot];
    return stored === 0 ? -1 : nodeIndex + branchCount + stored - 1 & 65535;
  }
  if (branchCount === 0)
    return -1;
  const packedKeySlots = branchCount + 1 >> 1;
  const branchEnd = nodeIndex + packedKeySlots + branchCount;
  for (let index = 0; index < branchCount; index++) {
    const packed = decodeTree[nodeIndex + (index >> 1)];
    const key = packed >> ((index & 1) << 3) & 255;
    if (key === char) {
      const pointerIndex = nodeIndex + packedKeySlots + index;
      return branchEnd + decodeTree[pointerIndex] & 65535;
    }
    if (key > char)
      return -1;
  }
  return -1;
}

// node_modules/htmlparser2/dist/Tokenizer.js
var CharCodes2;
(function(CharCodes3) {
  CharCodes3[CharCodes3["Tab"] = 9] = "Tab";
  CharCodes3[CharCodes3["NewLine"] = 10] = "NewLine";
  CharCodes3[CharCodes3["FormFeed"] = 12] = "FormFeed";
  CharCodes3[CharCodes3["CarriageReturn"] = 13] = "CarriageReturn";
  CharCodes3[CharCodes3["Space"] = 32] = "Space";
  CharCodes3[CharCodes3["ExclamationMark"] = 33] = "ExclamationMark";
  CharCodes3[CharCodes3["Number"] = 35] = "Number";
  CharCodes3[CharCodes3["Amp"] = 38] = "Amp";
  CharCodes3[CharCodes3["SingleQuote"] = 39] = "SingleQuote";
  CharCodes3[CharCodes3["DoubleQuote"] = 34] = "DoubleQuote";
  CharCodes3[CharCodes3["Dash"] = 45] = "Dash";
  CharCodes3[CharCodes3["Slash"] = 47] = "Slash";
  CharCodes3[CharCodes3["Zero"] = 48] = "Zero";
  CharCodes3[CharCodes3["Nine"] = 57] = "Nine";
  CharCodes3[CharCodes3["Semi"] = 59] = "Semi";
  CharCodes3[CharCodes3["Lt"] = 60] = "Lt";
  CharCodes3[CharCodes3["Eq"] = 61] = "Eq";
  CharCodes3[CharCodes3["Gt"] = 62] = "Gt";
  CharCodes3[CharCodes3["Questionmark"] = 63] = "Questionmark";
  CharCodes3[CharCodes3["UpperA"] = 65] = "UpperA";
  CharCodes3[CharCodes3["LowerA"] = 97] = "LowerA";
  CharCodes3[CharCodes3["UpperF"] = 70] = "UpperF";
  CharCodes3[CharCodes3["LowerF"] = 102] = "LowerF";
  CharCodes3[CharCodes3["UpperZ"] = 90] = "UpperZ";
  CharCodes3[CharCodes3["LowerZ"] = 122] = "LowerZ";
  CharCodes3[CharCodes3["LowerX"] = 120] = "LowerX";
  CharCodes3[CharCodes3["OpeningSquareBracket"] = 91] = "OpeningSquareBracket";
})(CharCodes2 || (CharCodes2 = {}));
var State;
(function(State2) {
  State2[State2["Text"] = 1] = "Text";
  State2[State2["BeforeTagName"] = 2] = "BeforeTagName";
  State2[State2["InTagName"] = 3] = "InTagName";
  State2[State2["InSelfClosingTag"] = 4] = "InSelfClosingTag";
  State2[State2["BeforeClosingTagName"] = 5] = "BeforeClosingTagName";
  State2[State2["InClosingTagName"] = 6] = "InClosingTagName";
  State2[State2["AfterClosingTagName"] = 7] = "AfterClosingTagName";
  State2[State2["BeforeAttributeName"] = 8] = "BeforeAttributeName";
  State2[State2["InAttributeName"] = 9] = "InAttributeName";
  State2[State2["AfterAttributeName"] = 10] = "AfterAttributeName";
  State2[State2["BeforeAttributeValue"] = 11] = "BeforeAttributeValue";
  State2[State2["InAttributeValueDq"] = 12] = "InAttributeValueDq";
  State2[State2["InAttributeValueSq"] = 13] = "InAttributeValueSq";
  State2[State2["InAttributeValueNq"] = 14] = "InAttributeValueNq";
  State2[State2["BeforeDeclaration"] = 15] = "BeforeDeclaration";
  State2[State2["InDeclaration"] = 16] = "InDeclaration";
  State2[State2["InProcessingInstruction"] = 17] = "InProcessingInstruction";
  State2[State2["BeforeComment"] = 18] = "BeforeComment";
  State2[State2["CDATASequence"] = 19] = "CDATASequence";
  State2[State2["DeclarationSequence"] = 20] = "DeclarationSequence";
  State2[State2["InSpecialComment"] = 21] = "InSpecialComment";
  State2[State2["InCommentLike"] = 22] = "InCommentLike";
  State2[State2["SpecialStartSequence"] = 23] = "SpecialStartSequence";
  State2[State2["InSpecialTag"] = 24] = "InSpecialTag";
  State2[State2["InPlainText"] = 25] = "InPlainText";
  State2[State2["InEntity"] = 26] = "InEntity";
})(State || (State = {}));
function isWhitespace(c2) {
  return c2 === CharCodes2.Space || c2 === CharCodes2.NewLine || c2 === CharCodes2.Tab || c2 === CharCodes2.FormFeed || c2 === CharCodes2.CarriageReturn;
}
function isEndOfTagSection(c2) {
  return c2 === CharCodes2.Slash || c2 === CharCodes2.Gt || isWhitespace(c2);
}
function isASCIIAlpha(c2) {
  return c2 >= CharCodes2.LowerA && c2 <= CharCodes2.LowerZ || c2 >= CharCodes2.UpperA && c2 <= CharCodes2.UpperZ;
}
var QuoteType;
(function(QuoteType2) {
  QuoteType2[QuoteType2["NoValue"] = 0] = "NoValue";
  QuoteType2[QuoteType2["Unquoted"] = 1] = "Unquoted";
  QuoteType2[QuoteType2["Single"] = 2] = "Single";
  QuoteType2[QuoteType2["Double"] = 3] = "Double";
})(QuoteType || (QuoteType = {}));
var Sequences = {
  Empty: new Uint8Array(0),
  Cdata: new Uint8Array([67, 68, 65, 84, 65, 91]),
  // CDATA[
  CdataEnd: new Uint8Array([93, 93, 62]),
  // ]]>
  CommentEnd: new Uint8Array([45, 45, 33, 62]),
  // `--!>`
  Doctype: new Uint8Array([100, 111, 99, 116, 121, 112, 101]),
  // `doctype`
  IframeEnd: new Uint8Array([60, 47, 105, 102, 114, 97, 109, 101]),
  // `</iframe`
  NoembedEnd: new Uint8Array([
    60,
    47,
    110,
    111,
    101,
    109,
    98,
    101,
    100
  ]),
  // `</noembed`
  NoframesEnd: new Uint8Array([
    60,
    47,
    110,
    111,
    102,
    114,
    97,
    109,
    101,
    115
  ]),
  // `</noframes`
  Plaintext: new Uint8Array([
    60,
    47,
    112,
    108,
    97,
    105,
    110,
    116,
    101,
    120,
    116
  ]),
  // `</plaintext`
  ScriptEnd: new Uint8Array([60, 47, 115, 99, 114, 105, 112, 116]),
  // `</script`
  StyleEnd: new Uint8Array([60, 47, 115, 116, 121, 108, 101]),
  // `</style`
  TitleEnd: new Uint8Array([60, 47, 116, 105, 116, 108, 101]),
  // `</title`
  TextareaEnd: new Uint8Array([
    60,
    47,
    116,
    101,
    120,
    116,
    97,
    114,
    101,
    97
  ]),
  // `</textarea`
  XmpEnd: new Uint8Array([60, 47, 120, 109, 112])
  // `</xmp`
};
var specialStartSequences = /* @__PURE__ */ new Map([
  [Sequences.IframeEnd[2], Sequences.IframeEnd],
  [Sequences.NoembedEnd[2], Sequences.NoembedEnd],
  [Sequences.Plaintext[2], Sequences.Plaintext],
  [Sequences.ScriptEnd[2], Sequences.ScriptEnd],
  [Sequences.TitleEnd[2], Sequences.TitleEnd],
  [Sequences.XmpEnd[2], Sequences.XmpEnd]
]);
var Tokenizer = class {
  cbs;
  /** The current state the tokenizer is in. */
  state = State.Text;
  /** The read buffer. */
  buffer = "";
  /** The beginning of the section that is currently being read. */
  sectionStart = 0;
  /** The index within the buffer that we are currently looking at. */
  index = 0;
  /** The start of the last entity. */
  entityStart = 0;
  /** Some behavior, eg. when decoding entities, is done while we are in another state. This keeps track of the other state type. */
  baseState = State.Text;
  /** For special parsing behavior inside of script and style tags. */
  isSpecial = false;
  /** Indicates whether the tokenizer has been paused. */
  running = true;
  /** The offset of the current buffer. */
  offset = 0;
  xmlMode;
  decodeEntities;
  recognizeSelfClosing;
  entityDecoder;
  constructor({ xmlMode = false, decodeEntities = true, recognizeSelfClosing = xmlMode }, cbs) {
    this.cbs = cbs;
    this.xmlMode = xmlMode;
    this.decodeEntities = decodeEntities;
    this.recognizeSelfClosing = recognizeSelfClosing;
    this.entityDecoder = new EntityDecoder(xmlMode ? xmlDecodeTree : htmlDecodeTree, (cp, consumed) => this.emitCodePoint(cp, consumed));
  }
  reset() {
    this.state = State.Text;
    this.buffer = "";
    this.sectionStart = 0;
    this.index = 0;
    this.baseState = State.Text;
    this.isSpecial = false;
    this.currentSequence = Sequences.Empty;
    this.sequenceIndex = 0;
    this.running = true;
    this.offset = 0;
  }
  write(chunk) {
    this.offset += this.buffer.length;
    this.buffer = chunk;
    this.parse();
  }
  end() {
    if (this.running)
      this.finish();
  }
  pause() {
    this.running = false;
  }
  resume() {
    this.running = true;
    if (this.index < this.buffer.length + this.offset) {
      this.parse();
    }
  }
  stateText(c2) {
    if (c2 === CharCodes2.Lt || !this.decodeEntities && this.fastForwardTo(CharCodes2.Lt)) {
      if (this.index > this.sectionStart) {
        this.cbs.ontext(this.sectionStart, this.index);
      }
      this.state = State.BeforeTagName;
      this.sectionStart = this.index;
    } else if (this.decodeEntities && c2 === CharCodes2.Amp) {
      this.startEntity();
    }
  }
  currentSequence = Sequences.Empty;
  sequenceIndex = 0;
  enterTagBody() {
    if (this.currentSequence === Sequences.Plaintext) {
      this.currentSequence = Sequences.Empty;
      this.state = State.InPlainText;
    } else if (this.isSpecial) {
      this.state = State.InSpecialTag;
      this.sequenceIndex = 0;
    } else {
      this.state = State.Text;
    }
  }
  /**
   * Match the opening tag name against an HTML text-only tag sequence.
   *
   * Some tags share an initial prefix (`script`/`style`, `title`/`textarea`,
   * `noembed`/`noframes`), so we may switch to an alternate sequence at the
   * first distinguishing byte.  On a successful full match we fall back to
   * the normal tag-name state; a later `>` will enter raw-text, RCDATA, or
   * plaintext mode based on `currentSequence` / `isSpecial`.
   * @param c Current character code point.
   */
  stateSpecialStartSequence(c2) {
    const lower = c2 | 32;
    if (this.sequenceIndex < this.currentSequence.length) {
      if (lower === this.currentSequence[this.sequenceIndex]) {
        this.sequenceIndex++;
        return;
      }
      if (this.sequenceIndex === 3) {
        if (this.currentSequence === Sequences.ScriptEnd && lower === Sequences.StyleEnd[3]) {
          this.currentSequence = Sequences.StyleEnd;
          this.sequenceIndex = 4;
          return;
        }
        if (this.currentSequence === Sequences.TitleEnd && lower === Sequences.TextareaEnd[3]) {
          this.currentSequence = Sequences.TextareaEnd;
          this.sequenceIndex = 4;
          return;
        }
      } else if (this.sequenceIndex === 4 && this.currentSequence === Sequences.NoembedEnd && lower === Sequences.NoframesEnd[4]) {
        this.currentSequence = Sequences.NoframesEnd;
        this.sequenceIndex = 5;
        return;
      }
    } else if (isEndOfTagSection(c2)) {
      this.sequenceIndex = 0;
      this.state = State.InTagName;
      this.stateInTagName(c2);
      return;
    }
    this.isSpecial = false;
    this.currentSequence = Sequences.Empty;
    this.sequenceIndex = 0;
    this.state = State.InTagName;
    this.stateInTagName(c2);
  }
  stateCDATASequence(c2) {
    if (c2 === Sequences.Cdata[this.sequenceIndex]) {
      if (++this.sequenceIndex === Sequences.Cdata.length) {
        this.state = State.InCommentLike;
        this.currentSequence = Sequences.CdataEnd;
        this.sequenceIndex = 0;
        this.sectionStart = this.index + 1;
      }
    } else {
      this.sequenceIndex = 0;
      if (this.xmlMode) {
        this.state = State.InDeclaration;
        this.stateInDeclaration(c2);
      } else {
        this.state = State.InSpecialComment;
        this.stateInSpecialComment(c2);
      }
    }
  }
  /**
   * When we wait for one specific character, we can speed things up
   * by skipping through the buffer until we find it.
   * @param c Current character code point.
   * @returns Whether the character was found.
   */
  fastForwardTo(c2) {
    while (++this.index < this.buffer.length + this.offset) {
      if (this.buffer.charCodeAt(this.index - this.offset) === c2) {
        return true;
      }
    }
    this.index = this.buffer.length + this.offset - 1;
    return false;
  }
  /**
   * Emit a comment token and return to the text state.
   * @param offset Number of characters in the end sequence that have already been matched.
   */
  emitComment(offset) {
    this.cbs.oncomment(this.sectionStart, this.index, offset);
    this.sequenceIndex = 0;
    this.sectionStart = this.index + 1;
    this.state = State.Text;
  }
  /**
   * Comments and CDATA end with `-->` and `]]>`.
   *
   * Their common qualities are:
   * - Their end sequences have a distinct character they start with.
   * - That character is then repeated, so we have to check multiple repeats.
   * - All characters but the start character of the sequence can be skipped.
   * @param c Current character code point.
   */
  stateInCommentLike(c2) {
    if (!this.xmlMode && this.currentSequence === Sequences.CommentEnd && this.sequenceIndex <= 1 && /*
     * We're still at the very start of the comment: the only
     * characters consumed since `<!--` are the dashes that
     * advanced sequenceIndex (0 for `<!-->`, 1 for `<!--->`).
     */
    this.index === this.sectionStart + this.sequenceIndex && c2 === CharCodes2.Gt) {
      this.emitComment(this.sequenceIndex);
    } else if (this.currentSequence === Sequences.CommentEnd && this.sequenceIndex === 2 && c2 === CharCodes2.Gt) {
      this.emitComment(2);
    } else if (this.currentSequence === Sequences.CommentEnd && this.sequenceIndex === this.currentSequence.length - 1 && c2 !== CharCodes2.Gt) {
      this.sequenceIndex = Number(c2 === CharCodes2.Dash);
    } else if (c2 === this.currentSequence[this.sequenceIndex]) {
      if (++this.sequenceIndex === this.currentSequence.length) {
        if (this.currentSequence === Sequences.CdataEnd) {
          this.cbs.oncdata(this.sectionStart, this.index, 2);
        } else {
          this.cbs.oncomment(this.sectionStart, this.index, 3);
        }
        this.sequenceIndex = 0;
        this.sectionStart = this.index + 1;
        this.state = State.Text;
      }
    } else if (this.sequenceIndex === 0) {
      if (this.fastForwardTo(this.currentSequence[0])) {
        this.sequenceIndex = 1;
      }
    } else if (c2 !== this.currentSequence[this.sequenceIndex - 1]) {
      this.sequenceIndex = 0;
    }
  }
  /**
   * HTML only allows ASCII alpha characters (a-z and A-Z) at the beginning of a tag name.
   *
   * XML allows a lot more characters here (@see https://www.w3.org/TR/REC-xml/#NT-NameStartChar).
   * We allow anything that wouldn't end the tag.
   * @param c Current character code point.
   */
  isTagStartChar(c2) {
    return this.xmlMode ? !isEndOfTagSection(c2) : isASCIIAlpha(c2);
  }
  /**
   * Scan raw-text / RCDATA content for the matching end tag.
   *
   * For RCDATA tags (`<title>`, `<textarea>`) entities are decoded inline.
   * For raw-text tags (`<script>`, `<style>`, etc.) we fast-forward to `<`.
   * @param c Current character code point.
   */
  stateInSpecialTag(c2) {
    if (this.sequenceIndex === this.currentSequence.length) {
      if (isEndOfTagSection(c2)) {
        const endOfText = this.index - this.currentSequence.length;
        if (this.sectionStart < endOfText) {
          const actualIndex = this.index;
          this.index = endOfText;
          this.cbs.ontext(this.sectionStart, endOfText);
          this.index = actualIndex;
        }
        this.isSpecial = false;
        this.sectionStart = endOfText + 2;
        this.stateInClosingTagName(c2);
        return;
      }
      this.sequenceIndex = 0;
    }
    if ((c2 | 32) === this.currentSequence[this.sequenceIndex]) {
      this.sequenceIndex += 1;
    } else if (this.sequenceIndex === 0) {
      if (this.currentSequence === Sequences.TitleEnd || this.currentSequence === Sequences.TextareaEnd) {
        if (this.decodeEntities && c2 === CharCodes2.Amp) {
          this.startEntity();
        }
      } else if (this.fastForwardTo(CharCodes2.Lt)) {
        this.sequenceIndex = 1;
      }
    } else {
      this.sequenceIndex = Number(c2 === CharCodes2.Lt);
    }
  }
  stateBeforeTagName(c2) {
    if (c2 === CharCodes2.ExclamationMark) {
      this.state = State.BeforeDeclaration;
      this.sectionStart = this.index + 1;
    } else if (c2 === CharCodes2.Questionmark) {
      if (this.xmlMode) {
        this.state = State.InProcessingInstruction;
        this.sequenceIndex = 0;
        this.sectionStart = this.index + 1;
      } else {
        this.state = State.InSpecialComment;
        this.sectionStart = this.index;
      }
    } else if (this.isTagStartChar(c2)) {
      this.sectionStart = this.index;
      const special = this.xmlMode || this.cbs.isInForeignContext?.() ? void 0 : specialStartSequences.get(c2 | 32);
      if (special === void 0) {
        this.state = State.InTagName;
      } else {
        this.isSpecial = true;
        this.currentSequence = special;
        this.sequenceIndex = 3;
        this.state = State.SpecialStartSequence;
      }
    } else if (c2 === CharCodes2.Slash) {
      this.state = State.BeforeClosingTagName;
    } else {
      this.state = State.Text;
      this.stateText(c2);
    }
  }
  stateInTagName(c2) {
    if (isEndOfTagSection(c2)) {
      this.cbs.onopentagname(this.sectionStart, this.index);
      this.sectionStart = -1;
      this.state = State.BeforeAttributeName;
      this.stateBeforeAttributeName(c2);
    }
  }
  stateBeforeClosingTagName(c2) {
    if (isWhitespace(c2)) {
      if (this.xmlMode) {
      } else {
        this.state = State.InSpecialComment;
        this.sectionStart = this.index;
      }
    } else if (c2 === CharCodes2.Gt) {
      this.state = State.Text;
      if (!this.xmlMode) {
        this.sectionStart = this.index + 1;
      }
    } else {
      this.state = this.isTagStartChar(c2) ? State.InClosingTagName : State.InSpecialComment;
      this.sectionStart = this.index;
    }
  }
  stateInClosingTagName(c2) {
    if (isEndOfTagSection(c2)) {
      this.cbs.onclosetag(this.sectionStart, this.index);
      this.sectionStart = -1;
      this.state = State.AfterClosingTagName;
      this.stateAfterClosingTagName(c2);
    }
  }
  stateAfterClosingTagName(c2) {
    if (c2 === CharCodes2.Gt || this.fastForwardTo(CharCodes2.Gt)) {
      this.state = State.Text;
      this.sectionStart = this.index + 1;
    }
  }
  stateBeforeAttributeName(c2) {
    if (c2 === CharCodes2.Gt) {
      this.cbs.onopentagend(this.index);
      this.enterTagBody();
      this.sectionStart = this.index + 1;
    } else if (c2 === CharCodes2.Slash) {
      this.state = State.InSelfClosingTag;
    } else if (!isWhitespace(c2)) {
      this.state = State.InAttributeName;
      this.sectionStart = this.index;
    }
  }
  /**
   * Handle `/` before `>` in an opening tag.
   *
   * In HTML mode, text-only tags ignore the self-closing flag and still enter
   * their raw-text/RCDATA/plaintext state unless self-closing tags are being
   * recognized. In XML mode, or for ordinary tags, the tokenizer returns to
   * regular text parsing after emitting the self-closing callback.
   * @param c Current character code point.
   */
  stateInSelfClosingTag(c2) {
    if (c2 === CharCodes2.Gt) {
      this.cbs.onselfclosingtag(this.index);
      this.sectionStart = this.index + 1;
      if (!this.recognizeSelfClosing) {
        this.enterTagBody();
        return;
      }
      this.state = State.Text;
      this.isSpecial = false;
      this.currentSequence = Sequences.Empty;
    } else if (!isWhitespace(c2)) {
      this.state = State.BeforeAttributeName;
      this.stateBeforeAttributeName(c2);
    }
  }
  stateInAttributeName(c2) {
    if (c2 === CharCodes2.Eq || isEndOfTagSection(c2)) {
      this.cbs.onattribname(this.sectionStart, this.index);
      this.sectionStart = this.index;
      this.state = State.AfterAttributeName;
      this.stateAfterAttributeName(c2);
    }
  }
  stateAfterAttributeName(c2) {
    if (c2 === CharCodes2.Eq) {
      this.state = State.BeforeAttributeValue;
    } else if (c2 === CharCodes2.Slash || c2 === CharCodes2.Gt) {
      this.cbs.onattribend(QuoteType.NoValue, this.sectionStart);
      this.sectionStart = -1;
      this.state = State.BeforeAttributeName;
      this.stateBeforeAttributeName(c2);
    } else if (!isWhitespace(c2)) {
      this.cbs.onattribend(QuoteType.NoValue, this.sectionStart);
      this.state = State.InAttributeName;
      this.sectionStart = this.index;
    }
  }
  stateBeforeAttributeValue(c2) {
    if (c2 === CharCodes2.DoubleQuote) {
      this.state = State.InAttributeValueDq;
      this.sectionStart = this.index + 1;
    } else if (c2 === CharCodes2.SingleQuote) {
      this.state = State.InAttributeValueSq;
      this.sectionStart = this.index + 1;
    } else if (!isWhitespace(c2)) {
      this.sectionStart = this.index;
      this.state = State.InAttributeValueNq;
      this.stateInAttributeValueNoQuotes(c2);
    }
  }
  handleInAttributeValue(c2, quote) {
    if (c2 === quote || !this.decodeEntities && this.fastForwardTo(quote)) {
      this.cbs.onattribdata(this.sectionStart, this.index);
      this.sectionStart = -1;
      this.cbs.onattribend(quote === CharCodes2.DoubleQuote ? QuoteType.Double : QuoteType.Single, this.index + 1);
      this.state = State.BeforeAttributeName;
    } else if (this.decodeEntities && c2 === CharCodes2.Amp) {
      this.startEntity();
    }
  }
  stateInAttributeValueDoubleQuotes(c2) {
    this.handleInAttributeValue(c2, CharCodes2.DoubleQuote);
  }
  stateInAttributeValueSingleQuotes(c2) {
    this.handleInAttributeValue(c2, CharCodes2.SingleQuote);
  }
  stateInAttributeValueNoQuotes(c2) {
    if (isWhitespace(c2) || c2 === CharCodes2.Gt) {
      this.cbs.onattribdata(this.sectionStart, this.index);
      this.sectionStart = -1;
      this.cbs.onattribend(QuoteType.Unquoted, this.index);
      this.state = State.BeforeAttributeName;
      this.stateBeforeAttributeName(c2);
    } else if (this.decodeEntities && c2 === CharCodes2.Amp) {
      this.startEntity();
    }
  }
  /**
   * Distinguish between CDATA, declarations, HTML comments, and HTML bogus
   * comments after `<!`.
   *
   * In HTML mode, only real comments and doctypes stay on declaration paths;
   * everything else becomes a bogus comment terminated by the next `>`.
   * @param c Current character code point.
   */
  stateBeforeDeclaration(c2) {
    if (c2 === CharCodes2.OpeningSquareBracket) {
      this.state = State.CDATASequence;
      this.sequenceIndex = 0;
    } else if (this.xmlMode) {
      this.state = c2 === CharCodes2.Dash ? State.BeforeComment : State.InDeclaration;
    } else if ((c2 | 32) === Sequences.Doctype[0]) {
      this.state = State.DeclarationSequence;
      this.currentSequence = Sequences.Doctype;
      this.sequenceIndex = 1;
    } else if (c2 === CharCodes2.Gt) {
      this.cbs.oncomment(this.sectionStart, this.index, 0);
      this.state = State.Text;
      this.sectionStart = this.index + 1;
    } else if (c2 === CharCodes2.Dash) {
      this.state = State.BeforeComment;
    } else {
      this.state = State.InSpecialComment;
    }
  }
  /**
   * Continue matching `doctype` after `<!d`.
   *
   * A full `doctype` match stays on the declaration path; any other name falls
   * back to an HTML bogus comment, which matches browser behavior for
   * non-doctype `<!...>` constructs.
   * @param c Current character code point.
   */
  stateDeclarationSequence(c2) {
    if (this.sequenceIndex === this.currentSequence.length) {
      this.state = State.InDeclaration;
      this.stateInDeclaration(c2);
    } else if ((c2 | 32) === this.currentSequence[this.sequenceIndex]) {
      this.sequenceIndex += 1;
    } else if (c2 === CharCodes2.Gt) {
      this.cbs.oncomment(this.sectionStart, this.index, 0);
      this.state = State.Text;
      this.sectionStart = this.index + 1;
    } else {
      this.state = State.InSpecialComment;
    }
  }
  stateInDeclaration(c2) {
    if (c2 === CharCodes2.Gt || this.fastForwardTo(CharCodes2.Gt)) {
      this.cbs.ondeclaration(this.sectionStart, this.index);
      this.state = State.Text;
      this.sectionStart = this.index + 1;
    }
  }
  /**
   * XML processing instructions (`<?...?>`).
   *
   * In HTML mode `<?` is routed to `InSpecialComment` instead, so this
   * state is only reachable in XML mode.
   * @param c Current character code point.
   */
  stateInProcessingInstruction(c2) {
    if (c2 === CharCodes2.Questionmark) {
      this.sequenceIndex = 1;
    } else if (c2 === CharCodes2.Gt && this.sequenceIndex === 1) {
      this.cbs.onprocessinginstruction(this.sectionStart, this.index - 1);
      this.sequenceIndex = 0;
      this.state = State.Text;
      this.sectionStart = this.index + 1;
    } else {
      this.sequenceIndex = Number(this.fastForwardTo(CharCodes2.Questionmark));
    }
  }
  stateBeforeComment(c2) {
    if (c2 === CharCodes2.Dash) {
      this.state = State.InCommentLike;
      this.currentSequence = Sequences.CommentEnd;
      this.sequenceIndex = 0;
      this.sectionStart = this.index + 1;
    } else if (this.xmlMode) {
      this.state = State.InDeclaration;
    } else if (c2 === CharCodes2.Gt) {
      this.cbs.oncomment(this.sectionStart, this.index, 0);
      this.state = State.Text;
      this.sectionStart = this.index + 1;
    } else {
      this.state = State.InSpecialComment;
    }
  }
  stateInSpecialComment(c2) {
    if (c2 === CharCodes2.Gt || this.fastForwardTo(CharCodes2.Gt)) {
      this.cbs.oncomment(this.sectionStart, this.index, 0);
      this.state = State.Text;
      this.sectionStart = this.index + 1;
    }
  }
  startEntity() {
    this.baseState = this.state;
    this.state = State.InEntity;
    this.entityStart = this.index;
    this.entityDecoder.startEntity(this.xmlMode ? DecodingMode.Strict : this.baseState === State.Text || this.baseState === State.InSpecialTag ? DecodingMode.Legacy : DecodingMode.Attribute);
  }
  stateInEntity() {
    const indexInBuffer = this.index - this.offset;
    const length = this.entityDecoder.write(this.buffer, indexInBuffer);
    if (length >= 0) {
      this.state = this.baseState;
      if (length === 0) {
        this.index -= 1;
      }
    } else {
      if (indexInBuffer < this.buffer.length && this.buffer.charCodeAt(indexInBuffer) === CharCodes2.Amp) {
        this.state = this.baseState;
        this.index -= 1;
        return;
      }
      this.index = this.offset + this.buffer.length - 1;
    }
  }
  /**
   * Remove data that has already been consumed from the buffer.
   */
  cleanup() {
    if (this.running && this.sectionStart !== this.index) {
      if (this.state === State.Text || this.state === State.InPlainText || this.state === State.InSpecialTag && this.sequenceIndex === 0) {
        this.cbs.ontext(this.sectionStart, this.index);
        this.sectionStart = this.index;
      } else if (this.state === State.InAttributeValueDq || this.state === State.InAttributeValueSq || this.state === State.InAttributeValueNq) {
        this.cbs.onattribdata(this.sectionStart, this.index);
        this.sectionStart = this.index;
      }
    }
  }
  shouldContinue() {
    return this.index < this.buffer.length + this.offset && this.running;
  }
  /**
   * Iterates through the buffer, calling the function corresponding to the current state.
   *
   * States that are more likely to be hit are higher up, as a performance improvement.
   */
  parse() {
    while (this.shouldContinue()) {
      const c2 = this.buffer.charCodeAt(this.index - this.offset);
      switch (this.state) {
        case State.Text: {
          this.stateText(c2);
          break;
        }
        case State.InPlainText: {
          this.index = this.buffer.length + this.offset - 1;
          break;
        }
        case State.SpecialStartSequence: {
          this.stateSpecialStartSequence(c2);
          break;
        }
        case State.InSpecialTag: {
          this.stateInSpecialTag(c2);
          break;
        }
        case State.CDATASequence: {
          this.stateCDATASequence(c2);
          break;
        }
        case State.DeclarationSequence: {
          this.stateDeclarationSequence(c2);
          break;
        }
        case State.InAttributeValueDq: {
          this.stateInAttributeValueDoubleQuotes(c2);
          break;
        }
        case State.InAttributeName: {
          this.stateInAttributeName(c2);
          break;
        }
        case State.InCommentLike: {
          this.stateInCommentLike(c2);
          break;
        }
        case State.InSpecialComment: {
          this.stateInSpecialComment(c2);
          break;
        }
        case State.BeforeAttributeName: {
          this.stateBeforeAttributeName(c2);
          break;
        }
        case State.InTagName: {
          this.stateInTagName(c2);
          break;
        }
        case State.InClosingTagName: {
          this.stateInClosingTagName(c2);
          break;
        }
        case State.BeforeTagName: {
          this.stateBeforeTagName(c2);
          break;
        }
        case State.AfterAttributeName: {
          this.stateAfterAttributeName(c2);
          break;
        }
        case State.InAttributeValueSq: {
          this.stateInAttributeValueSingleQuotes(c2);
          break;
        }
        case State.BeforeAttributeValue: {
          this.stateBeforeAttributeValue(c2);
          break;
        }
        case State.BeforeClosingTagName: {
          this.stateBeforeClosingTagName(c2);
          break;
        }
        case State.AfterClosingTagName: {
          this.stateAfterClosingTagName(c2);
          break;
        }
        case State.InAttributeValueNq: {
          this.stateInAttributeValueNoQuotes(c2);
          break;
        }
        case State.InSelfClosingTag: {
          this.stateInSelfClosingTag(c2);
          break;
        }
        case State.InDeclaration: {
          this.stateInDeclaration(c2);
          break;
        }
        case State.BeforeDeclaration: {
          this.stateBeforeDeclaration(c2);
          break;
        }
        case State.BeforeComment: {
          this.stateBeforeComment(c2);
          break;
        }
        case State.InProcessingInstruction: {
          this.stateInProcessingInstruction(c2);
          break;
        }
        case State.InEntity: {
          this.stateInEntity();
          break;
        }
      }
      this.index++;
    }
    this.cleanup();
  }
  finish() {
    if (this.state === State.InEntity) {
      this.entityDecoder.end();
      this.state = this.baseState;
    }
    this.handleTrailingData();
    this.cbs.onend();
  }
  handleTrailingCommentLikeData(endIndex) {
    if (this.state !== State.InCommentLike) {
      return false;
    }
    if (this.currentSequence === Sequences.CdataEnd) {
      if (this.xmlMode) {
        if (this.sectionStart < endIndex) {
          this.cbs.oncdata(this.sectionStart, endIndex, 0);
        }
      } else {
        const cdataStart = this.sectionStart - Sequences.Cdata.length - 1;
        this.cbs.oncomment(cdataStart, endIndex, 0);
      }
    } else {
      const offset = this.xmlMode ? 0 : Math.min(this.sequenceIndex, Sequences.CommentEnd.length - 1);
      this.cbs.oncomment(this.sectionStart, endIndex, offset);
    }
    return true;
  }
  handleTrailingMarkupDeclaration(endIndex) {
    if (this.xmlMode) {
      switch (this.state) {
        case State.InSpecialComment:
        case State.BeforeComment:
        case State.CDATASequence:
        case State.DeclarationSequence:
        case State.InDeclaration: {
          this.cbs.ontext(this.sectionStart, endIndex);
          return true;
        }
        default: {
          return false;
        }
      }
    }
    switch (this.state) {
      case State.BeforeDeclaration:
      case State.InSpecialComment:
      case State.BeforeComment:
      case State.CDATASequence: {
        this.cbs.oncomment(this.sectionStart, endIndex, 0);
        return true;
      }
      case State.DeclarationSequence: {
        if (this.sequenceIndex !== Sequences.Doctype.length) {
          this.cbs.oncomment(this.sectionStart, endIndex, 0);
        }
        return true;
      }
      case State.InDeclaration: {
        return true;
      }
      default: {
        return false;
      }
    }
  }
  /** Handle any trailing data. */
  handleTrailingData() {
    const endIndex = this.buffer.length + this.offset;
    if (this.handleTrailingCommentLikeData(endIndex) || this.handleTrailingMarkupDeclaration(endIndex)) {
      return;
    }
    if (this.sectionStart >= endIndex) {
      return;
    }
    switch (this.state) {
      case State.InTagName:
      case State.BeforeAttributeName:
      case State.BeforeAttributeValue:
      case State.AfterAttributeName:
      case State.InAttributeName:
      case State.InAttributeValueSq:
      case State.InAttributeValueDq:
      case State.InAttributeValueNq:
      case State.InClosingTagName: {
        break;
      }
      default: {
        this.cbs.ontext(this.sectionStart, endIndex);
      }
    }
  }
  emitCodePoint(cp, consumed) {
    if (this.baseState !== State.Text && this.baseState !== State.InSpecialTag) {
      if (this.sectionStart < this.entityStart) {
        this.cbs.onattribdata(this.sectionStart, this.entityStart);
      }
      this.sectionStart = this.entityStart + consumed;
      this.index = this.sectionStart - 1;
      this.cbs.onattribentity(cp);
    } else {
      if (this.sectionStart < this.entityStart) {
        this.cbs.ontext(this.sectionStart, this.entityStart);
      }
      this.sectionStart = this.entityStart + consumed;
      this.index = this.sectionStart - 1;
      this.cbs.ontextentity(cp, this.sectionStart);
    }
  }
};

// node_modules/htmlparser2/dist/Parser.js
var { fromCodePoint } = String;
var formTags = /* @__PURE__ */ new Set([
  "input",
  "option",
  "optgroup",
  "select",
  "button",
  "datalist",
  "textarea"
]);
var pTag = /* @__PURE__ */ new Set(["p"]);
var headingTags = /* @__PURE__ */ new Set(["h1", "h2", "h3", "h4", "h5", "h6", "p"]);
var tableSectionTags = /* @__PURE__ */ new Set(["thead", "tbody"]);
var ddtTags = /* @__PURE__ */ new Set(["dd", "dt"]);
var rtpTags = /* @__PURE__ */ new Set(["rt", "rp"]);
var openImpliesClose = /* @__PURE__ */ new Map([
  ["tr", /* @__PURE__ */ new Set(["tr", "th", "td"])],
  ["th", /* @__PURE__ */ new Set(["th"])],
  ["td", /* @__PURE__ */ new Set(["thead", "th", "td"])],
  ["body", /* @__PURE__ */ new Set(["head", "link", "script"])],
  ["a", /* @__PURE__ */ new Set(["a"])],
  ["li", /* @__PURE__ */ new Set(["li"])],
  ["p", pTag],
  ["h1", headingTags],
  ["h2", headingTags],
  ["h3", headingTags],
  ["h4", headingTags],
  ["h5", headingTags],
  ["h6", headingTags],
  ["select", formTags],
  ["input", formTags],
  ["output", formTags],
  ["button", formTags],
  ["datalist", formTags],
  ["textarea", formTags],
  ["option", /* @__PURE__ */ new Set(["option"])],
  ["optgroup", /* @__PURE__ */ new Set(["optgroup", "option"])],
  ["dd", ddtTags],
  ["dt", ddtTags],
  ["address", pTag],
  ["article", pTag],
  ["aside", pTag],
  ["blockquote", pTag],
  ["details", pTag],
  ["div", pTag],
  ["dl", pTag],
  ["fieldset", pTag],
  ["figcaption", pTag],
  ["figure", pTag],
  ["footer", pTag],
  ["form", pTag],
  ["header", pTag],
  ["hr", pTag],
  ["main", pTag],
  ["nav", pTag],
  ["ol", pTag],
  ["pre", pTag],
  ["section", pTag],
  ["table", pTag],
  ["ul", pTag],
  ["rt", rtpTags],
  ["rp", rtpTags],
  ["tbody", tableSectionTags],
  ["tfoot", tableSectionTags]
]);
var DOCUMENT_TYPE = "doctype";
var voidElements = /* @__PURE__ */ new Set([
  "area",
  "base",
  "basefont",
  "br",
  "col",
  "command",
  "embed",
  "frame",
  "hr",
  "img",
  "input",
  "isindex",
  "keygen",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr"
]);
var foreignContextElements = /* @__PURE__ */ new Set(["math", "svg"]);
var htmlIntegrationElements = /* @__PURE__ */ new Set([
  "mi",
  "mo",
  "mn",
  "ms",
  "mtext",
  "annotation-xml",
  "foreignObject",
  "desc",
  "title"
]);
var svgTagNameAdjustments = /* @__PURE__ */ new Map([
  ["altglyph", "altGlyph"],
  ["altglyphdef", "altGlyphDef"],
  ["altglyphitem", "altGlyphItem"],
  ["animatecolor", "animateColor"],
  ["animatemotion", "animateMotion"],
  ["animatetransform", "animateTransform"],
  ["clippath", "clipPath"],
  ["feblend", "feBlend"],
  ["fecolormatrix", "feColorMatrix"],
  ["fecomponenttransfer", "feComponentTransfer"],
  ["fecomposite", "feComposite"],
  ["feconvolvematrix", "feConvolveMatrix"],
  ["fediffuselighting", "feDiffuseLighting"],
  ["fedisplacementmap", "feDisplacementMap"],
  ["fedistantlight", "feDistantLight"],
  ["fedropshadow", "feDropShadow"],
  ["feflood", "feFlood"],
  ["fefunca", "feFuncA"],
  ["fefuncb", "feFuncB"],
  ["fefuncg", "feFuncG"],
  ["fefuncr", "feFuncR"],
  ["fegaussianblur", "feGaussianBlur"],
  ["feimage", "feImage"],
  ["femerge", "feMerge"],
  ["femergenode", "feMergeNode"],
  ["femorphology", "feMorphology"],
  ["feoffset", "feOffset"],
  ["fepointlight", "fePointLight"],
  ["fespecularlighting", "feSpecularLighting"],
  ["fespotlight", "feSpotLight"],
  ["fetile", "feTile"],
  ["feturbulence", "feTurbulence"],
  ["foreignobject", "foreignObject"],
  ["glyphref", "glyphRef"],
  ["lineargradient", "linearGradient"],
  ["radialgradient", "radialGradient"],
  ["textpath", "textPath"]
]);
var ForeignContext;
(function(ForeignContext2) {
  ForeignContext2[ForeignContext2["None"] = 0] = "None";
  ForeignContext2[ForeignContext2["Svg"] = 1] = "Svg";
  ForeignContext2[ForeignContext2["MathML"] = 2] = "MathML";
})(ForeignContext || (ForeignContext = {}));
var reNameEnd = /\s|\//;
var Parser = class {
  options;
  /** The start index of the last event. */
  startIndex = 0;
  /** The end index of the last event. */
  endIndex = 0;
  /**
   * Store the start index of the current open tag,
   * so we can update the start index for attributes.
   */
  openTagStart = 0;
  tagname = "";
  attribname = "";
  attribvalue = "";
  attribs = null;
  stack = [];
  foreignContext;
  cbs;
  lowerCaseTagNames;
  lowerCaseAttributeNames;
  recognizeSelfClosing;
  /** We are parsing HTML. Inverse of the `xmlMode` option. */
  htmlMode;
  tokenizer;
  buffers = [];
  bufferOffset = 0;
  /** The index of the last written buffer. Used when resuming after a `pause()`. */
  writeIndex = 0;
  /** Indicates whether the parser has finished running / `.end` has been called. */
  ended = false;
  constructor(cbs, options = {}) {
    this.options = options;
    this.cbs = cbs ?? {};
    this.htmlMode = !this.options.xmlMode;
    this.lowerCaseTagNames = options.lowerCaseTags ?? this.htmlMode;
    this.lowerCaseAttributeNames = options.lowerCaseAttributeNames ?? this.htmlMode;
    this.recognizeSelfClosing = options.recognizeSelfClosing ?? !this.htmlMode;
    this.tokenizer = new (options.Tokenizer ?? Tokenizer)(this.options, this);
    this.foreignContext = [ForeignContext.None];
    this.cbs.onparserinit?.(this);
  }
  // Tokenizer event handlers
  /**
   * @param start Start index for the current parser event.
   * @param endIndex End index for the current parser event.
   * @internal
   */
  ontext(start, endIndex) {
    const data = this.getSlice(start, endIndex);
    this.endIndex = endIndex - 1;
    this.cbs.ontext?.(data);
    this.startIndex = endIndex;
  }
  /**
   * @param cp Current Unicode code point.
   * @param endIndex End index for the current parser event.
   * @internal
   */
  ontextentity(cp, endIndex) {
    this.endIndex = endIndex - 1;
    this.cbs.ontext?.(fromCodePoint(cp));
    this.startIndex = endIndex;
  }
  /** @internal */
  isInForeignContext() {
    return this.foreignContext[0] !== ForeignContext.None;
  }
  /**
   * Checks if the current tag is a void element. Override this if you want
   * to specify your own additional void elements.
   * @param name Name of the pseudo selector.
   */
  isVoidElement(name) {
    return this.htmlMode && voidElements.has(name);
  }
  /**
   * Read a tag name from the buffer.
   *
   * When `lowerCaseTagNames` is enabled (the default in HTML mode), the name
   * is lowercased and may be adjusted for SVG casing or the `image` → `img`
   * alias.
   * @param start Start index of the tag name in the buffer.
   * @param endIndex End index of the tag name in the buffer.
   */
  readTagName(start, endIndex) {
    const name = this.lowerCaseTagNames ? this.getSlice(start, endIndex).toLowerCase() : this.getSlice(start, endIndex);
    if (!(this.lowerCaseTagNames && this.htmlMode)) {
      return name;
    }
    if (this.foreignContext[0] === ForeignContext.Svg) {
      return svgTagNameAdjustments.get(name) ?? name;
    }
    if (this.foreignContext.length > 1) {
      const adjusted = svgTagNameAdjustments.get(name);
      if (adjusted !== void 0 && this.stack.includes(adjusted)) {
        return adjusted;
      }
    }
    if (!this.isInForeignContext()) {
      return name === "image" ? "img" : name;
    }
    return name;
  }
  /**
   * @param start Start index for the current parser event.
   * @param endIndex End index for the current parser event.
   * @internal
   */
  onopentagname(start, endIndex) {
    this.endIndex = endIndex;
    this.emitOpenTag(this.readTagName(start, endIndex));
  }
  emitOpenTag(name) {
    this.openTagStart = this.startIndex;
    this.tagname = name;
    if (this.htmlMode && name === "form" && this.stack.includes("form")) {
      this.tagname = "";
      return;
    }
    const impliesClose = this.htmlMode && openImpliesClose.get(name);
    if (impliesClose) {
      while (this.stack.length > 0 && impliesClose.has(this.stack[0])) {
        this.popElement(true);
      }
    }
    if (!this.isVoidElement(name)) {
      this.stack.unshift(name);
      if (this.htmlMode) {
        if (name === "svg") {
          this.foreignContext.unshift(ForeignContext.Svg);
        } else if (name === "math") {
          this.foreignContext.unshift(ForeignContext.MathML);
        } else if (htmlIntegrationElements.has(name)) {
          this.foreignContext.unshift(ForeignContext.None);
        }
      }
    }
    this.cbs.onopentagname?.(name);
    if (this.cbs.onopentag)
      this.attribs = {};
  }
  endOpenTag(isImplied) {
    this.startIndex = this.openTagStart;
    if (this.attribs) {
      this.cbs.onopentag?.(this.tagname, this.attribs, isImplied);
      this.attribs = null;
    }
    if (this.cbs.onclosetag && this.isVoidElement(this.tagname)) {
      this.cbs.onclosetag(this.tagname, true);
    }
    this.tagname = "";
  }
  /**
   * @param endIndex End index for the current parser event.
   * @internal
   */
  onopentagend(endIndex) {
    this.endIndex = endIndex;
    this.endOpenTag(false);
    this.startIndex = endIndex + 1;
  }
  /**
   * @param start Start index for the current parser event.
   * @param endIndex End index for the current parser event.
   * @internal
   */
  onclosetag(start, endIndex) {
    this.endIndex = endIndex;
    const name = this.readTagName(start, endIndex);
    if (!this.isVoidElement(name)) {
      const pos = this.stack.indexOf(name);
      if (pos !== -1) {
        for (let index = 0; index < pos; index++) {
          this.popElement(true);
        }
        this.popElement(false);
      } else if (this.htmlMode && name === "p") {
        this.emitOpenTag("p");
        this.closeCurrentTag(true);
      }
    } else if (this.htmlMode && name === "br") {
      this.cbs.onopentagname?.("br");
      this.cbs.onopentag?.("br", {}, true);
      this.cbs.onclosetag?.("br", false);
    }
    this.startIndex = endIndex + 1;
  }
  /**
   * @param endIndex End index for the current parser event.
   * @internal
   */
  onselfclosingtag(endIndex) {
    this.endIndex = endIndex;
    if (this.recognizeSelfClosing || this.isInForeignContext()) {
      this.closeCurrentTag(false);
      this.startIndex = endIndex + 1;
    } else {
      this.onopentagend(endIndex);
    }
  }
  /**
   * Pop the top element off the stack, emit a close event, and maintain
   * the foreign context stack.
   * @param implied Whether this close is implied (not from an explicit end tag).
   */
  popElement(implied) {
    const element = this.stack.shift();
    if (this.htmlMode && (foreignContextElements.has(element) || htmlIntegrationElements.has(element))) {
      this.foreignContext.shift();
    }
    this.cbs.onclosetag?.(element, implied);
  }
  closeCurrentTag(isOpenImplied) {
    const name = this.tagname;
    this.endOpenTag(isOpenImplied);
    if (this.stack[0] === name) {
      this.popElement(!isOpenImplied);
    }
  }
  /**
   * @param start Start index for the current parser event.
   * @param endIndex End index for the current parser event.
   * @internal
   */
  onattribname(start, endIndex) {
    this.startIndex = start;
    const name = this.getSlice(start, endIndex);
    this.attribname = this.lowerCaseAttributeNames ? name.toLowerCase() : name;
  }
  /**
   * @param start Start index for the current parser event.
   * @param endIndex End index for the current parser event.
   * @internal
   */
  onattribdata(start, endIndex) {
    this.attribvalue += this.getSlice(start, endIndex);
  }
  /**
   * @param cp Current Unicode code point.
   * @internal
   */
  onattribentity(cp) {
    this.attribvalue += fromCodePoint(cp);
  }
  /**
   * @param quote Quote type used for the current attribute.
   * @param endIndex End index for the current parser event.
   * @internal
   */
  onattribend(quote, endIndex) {
    this.endIndex = endIndex;
    this.cbs.onattribute?.(this.attribname, this.attribvalue, quote === QuoteType.Double ? '"' : quote === QuoteType.Single ? "'" : quote === QuoteType.NoValue ? void 0 : null);
    if (this.attribs && !Object.hasOwn(this.attribs, this.attribname)) {
      this.attribs[this.attribname] = this.attribvalue;
    }
    this.attribvalue = "";
  }
  getInstructionName(value) {
    const index = value.search(reNameEnd);
    let name = index < 0 ? value : value.substr(0, index);
    if (this.lowerCaseTagNames) {
      name = name.toLowerCase();
    }
    return name;
  }
  /**
   * @param start Start index for the current parser event.
   * @param endIndex End index for the current parser event.
   * @internal
   */
  ondeclaration(start, endIndex) {
    this.endIndex = endIndex;
    const value = this.getSlice(start, endIndex);
    if (this.cbs.onprocessinginstruction) {
      const name = this.htmlMode ? this.lowerCaseTagNames ? DOCUMENT_TYPE : value.slice(0, DOCUMENT_TYPE.length) : this.getInstructionName(value);
      this.cbs.onprocessinginstruction(`!${name}`, `!${value}`);
    }
    this.startIndex = endIndex + 1;
  }
  /**
   * @param start Start index for the current parser event.
   * @param endIndex End index for the current parser event.
   * @internal
   */
  onprocessinginstruction(start, endIndex) {
    this.endIndex = endIndex;
    const value = this.getSlice(start, endIndex);
    if (this.cbs.onprocessinginstruction) {
      const name = this.getInstructionName(value);
      this.cbs.onprocessinginstruction(`?${name}`, `?${value}`);
    }
    this.startIndex = endIndex + 1;
  }
  /**
   * @param start Start index for the current parser event.
   * @param endIndex End index for the current parser event.
   * @param offset Offset applied when computing parser indices.
   * @internal
   */
  oncomment(start, endIndex, offset) {
    this.endIndex = endIndex;
    this.cbs.oncomment?.(this.getSlice(start, endIndex - offset));
    this.cbs.oncommentend?.();
    this.startIndex = endIndex + 1;
  }
  /**
   * @param start Start index for the current parser event.
   * @param endIndex End index for the current parser event.
   * @param offset Offset applied when computing parser indices.
   * @internal
   */
  oncdata(start, endIndex, offset) {
    this.endIndex = endIndex;
    const value = this.getSlice(start, endIndex - offset);
    if (!this.htmlMode || this.options.recognizeCDATA) {
      this.cbs.oncdatastart?.();
      this.cbs.ontext?.(value);
      this.cbs.oncdataend?.();
    } else if (this.isInForeignContext()) {
      this.cbs.ontext?.(value);
    } else {
      this.cbs.oncomment?.(`[CDATA[${value}]]`);
      this.cbs.oncommentend?.();
    }
    this.startIndex = endIndex + 1;
  }
  /** @internal */
  onend() {
    if (this.cbs.onclosetag) {
      this.endIndex = this.startIndex;
      for (let index = 0; index < this.stack.length; index++) {
        this.cbs.onclosetag(this.stack[index], true);
      }
    }
    this.cbs.onend?.();
  }
  /**
   * Resets the parser to a blank state, ready to parse a new HTML document
   */
  reset() {
    this.cbs.onreset?.();
    this.tokenizer.reset();
    this.tagname = "";
    this.attribname = "";
    this.attribvalue = "";
    this.attribs = null;
    this.stack.length = 0;
    this.startIndex = 0;
    this.endIndex = 0;
    this.cbs.onparserinit?.(this);
    this.buffers.length = 0;
    this.foreignContext.length = 0;
    this.foreignContext.unshift(ForeignContext.None);
    this.bufferOffset = 0;
    this.writeIndex = 0;
    this.ended = false;
  }
  /**
   * Resets the parser, then parses a complete document and
   * pushes it to the handler.
   * @param data Document to parse.
   */
  parseComplete(data) {
    this.reset();
    this.end(data);
  }
  getSlice(start, end) {
    if (start === end) {
      return "";
    }
    while (start - this.bufferOffset >= this.buffers[0].length) {
      this.shiftBuffer();
    }
    let slice = this.buffers[0].slice(start - this.bufferOffset, end - this.bufferOffset);
    while (end - this.bufferOffset > this.buffers[0].length) {
      this.shiftBuffer();
      slice += this.buffers[0].slice(0, end - this.bufferOffset);
    }
    return slice;
  }
  shiftBuffer() {
    this.bufferOffset += this.buffers[0].length;
    this.writeIndex--;
    this.buffers.shift();
  }
  /**
   * Parses a chunk of data and calls the corresponding callbacks.
   * @param chunk Chunk to parse.
   */
  write(chunk) {
    if (this.ended) {
      this.cbs.onerror?.(new Error(".write() after done!"));
      return;
    }
    this.buffers.push(chunk);
    if (this.tokenizer.running) {
      this.tokenizer.write(chunk);
      this.writeIndex++;
    }
  }
  /**
   * Parses the end of the buffer and clears the stack, calls onend.
   * @param chunk Optional final chunk to parse.
   */
  end(chunk) {
    if (this.ended) {
      this.cbs.onerror?.(new Error(".end() after done!"));
      return;
    }
    if (chunk)
      this.write(chunk);
    this.ended = true;
    this.tokenizer.end();
  }
  /**
   * Pauses parsing. The parser won't emit events until `resume` is called.
   */
  pause() {
    this.tokenizer.pause();
  }
  /**
   * Resumes parsing after `pause` was called.
   */
  resume() {
    this.tokenizer.resume();
    while (this.tokenizer.running && this.writeIndex < this.buffers.length) {
      this.tokenizer.write(this.buffers[this.writeIndex++]);
    }
    if (this.ended)
      this.tokenizer.end();
  }
};

// node_modules/domelementtype/dist/index.js
var ElementType;
(function(ElementType2) {
  ElementType2["Root"] = "root";
  ElementType2["Text"] = "text";
  ElementType2["Directive"] = "directive";
  ElementType2["Comment"] = "comment";
  ElementType2["Script"] = "script";
  ElementType2["Style"] = "style";
  ElementType2["Tag"] = "tag";
  ElementType2["CDATA"] = "cdata";
  ElementType2["Doctype"] = "doctype";
})(ElementType || (ElementType = {}));
function isTag(element) {
  return element.type === ElementType.Tag || element.type === ElementType.Script || element.type === ElementType.Style;
}
var Root = ElementType.Root;
var Text = ElementType.Text;
var Directive = ElementType.Directive;
var Comment = ElementType.Comment;
var Script = ElementType.Script;
var Style = ElementType.Style;
var Tag = ElementType.Tag;
var CDATA = ElementType.CDATA;
var Doctype = ElementType.Doctype;

// node_modules/domhandler/dist/node.js
var Node = class {
  /** Parent of the node */
  parent = null;
  /** Previous sibling */
  prev = null;
  /** Next sibling */
  next = null;
  /** The start index of the node. Requires `withStartIndices` on the handler to be `true. */
  startIndex = null;
  /** The end index of the node. Requires `withEndIndices` on the handler to be `true. */
  endIndex = null;
  // Read-write aliases for properties
  /**
   * Same as {@link parent}.
   * [DOM spec](https://dom.spec.whatwg.org)-compatible alias.
   */
  get parentNode() {
    return this.parent;
  }
  set parentNode(parent) {
    this.parent = parent;
  }
  /**
   * Same as {@link prev}.
   * [DOM spec](https://dom.spec.whatwg.org)-compatible alias.
   */
  get previousSibling() {
    return this.prev;
  }
  set previousSibling(previous) {
    this.prev = previous;
  }
  /**
   * Same as {@link next}.
   * [DOM spec](https://dom.spec.whatwg.org)-compatible alias.
   */
  get nextSibling() {
    return this.next;
  }
  set nextSibling(next) {
    this.next = next;
  }
  /**
   * Clone this node, and optionally its children.
   * @param recursive Clone child nodes as well.
   * @returns A clone of the node.
   */
  cloneNode(recursive = false) {
    return cloneNode2(this, recursive);
  }
};
var DataNode = class extends Node {
  data;
  /**
   * @param data The content of the data node
   */
  constructor(data) {
    super();
    this.data = data;
  }
  /**
   * Same as {@link data}.
   * [DOM spec](https://dom.spec.whatwg.org)-compatible alias.
   */
  get nodeValue() {
    return this.data;
  }
  set nodeValue(data) {
    this.data = data;
  }
};
var Text2 = class extends DataNode {
  type = ElementType.Text;
  get nodeType() {
    return 3;
  }
};
var Comment2 = class extends DataNode {
  type = ElementType.Comment;
  get nodeType() {
    return 8;
  }
};
var ProcessingInstruction = class extends DataNode {
  type = ElementType.Directive;
  name;
  constructor(name, data) {
    super(data);
    this.name = name;
  }
  get nodeType() {
    return 1;
  }
  /** If this is a doctype, the document type name (parse5 only). */
  "x-name";
  /** If this is a doctype, the document type public identifier (parse5 only). */
  "x-publicId";
  /** If this is a doctype, the document type system identifier (parse5 only). */
  "x-systemId";
};
var NodeWithChildren = class extends Node {
  children;
  /**
   * @param children Children of the node. Only certain node types can have children.
   */
  constructor(children) {
    super();
    this.children = children;
  }
  // Aliases
  /** First child of the node. */
  get firstChild() {
    return this.children[0] ?? null;
  }
  /** Last child of the node. */
  get lastChild() {
    return this.children.length > 0 ? this.children[this.children.length - 1] : null;
  }
  /**
   * Same as {@link children}.
   * [DOM spec](https://dom.spec.whatwg.org)-compatible alias.
   */
  get childNodes() {
    return this.children;
  }
  set childNodes(children) {
    this.children = children;
  }
};
var CDATA2 = class extends NodeWithChildren {
  type = ElementType.CDATA;
  get nodeType() {
    return 4;
  }
};
var Document = class extends NodeWithChildren {
  type = ElementType.Root;
  get nodeType() {
    return 9;
  }
};
var Element2 = class extends NodeWithChildren {
  name;
  attribs;
  type;
  /**
   * @param name Name of the tag, eg. `div`, `span`.
   * @param attribs Object mapping attribute names to attribute values.
   * @param children Children of the node.
   * @param type Node type used for the new node instance.
   */
  constructor(name, attribs, children = [], type = name === "script" ? ElementType.Script : name === "style" ? ElementType.Style : ElementType.Tag) {
    super(children);
    this.name = name;
    this.attribs = attribs;
    this.type = type;
  }
  get nodeType() {
    return 1;
  }
  // DOM Level 1 aliases
  /**
   * Same as {@link name}.
   * [DOM spec](https://dom.spec.whatwg.org)-compatible alias.
   */
  get tagName() {
    return this.name;
  }
  set tagName(name) {
    this.name = name;
  }
  get attributes() {
    return Object.keys(this.attribs).map((name) => ({
      name,
      value: this.attribs[name],
      namespace: this["x-attribsNamespace"]?.[name],
      prefix: this["x-attribsPrefix"]?.[name]
    }));
  }
  /** Element namespace (parse5 only). */
  namespace;
  /** Element attribute namespaces (parse5 only). */
  "x-attribsNamespace";
  /** Element attribute namespace-related prefixes (parse5 only). */
  "x-attribsPrefix";
};
function isTag2(node) {
  return isTag(node);
}
function isCDATA(node) {
  return node.type === ElementType.CDATA;
}
function isText(node) {
  return node.type === ElementType.Text;
}
function isComment(node) {
  return node.type === ElementType.Comment;
}
function isDirective(node) {
  return node.type === ElementType.Directive;
}
function isDocument(node) {
  return node.type === ElementType.Root;
}
function hasChildren(node) {
  return Object.hasOwn(node, "children");
}
function cloneNode2(node, recursive = false) {
  let result;
  if (isText(node)) {
    result = new Text2(node.data);
  } else if (isComment(node)) {
    result = new Comment2(node.data);
  } else if (isTag2(node)) {
    const children = recursive ? cloneChildren(node.children) : [];
    const clone = new Element2(node.name, { ...node.attribs }, children);
    for (const child of children) {
      child.parent = clone;
    }
    if (node.namespace != null) {
      clone.namespace = node.namespace;
    }
    if (node["x-attribsNamespace"]) {
      clone["x-attribsNamespace"] = { ...node["x-attribsNamespace"] };
    }
    if (node["x-attribsPrefix"]) {
      clone["x-attribsPrefix"] = { ...node["x-attribsPrefix"] };
    }
    result = clone;
  } else if (isCDATA(node)) {
    const children = recursive ? cloneChildren(node.children) : [];
    const clone = new CDATA2(children);
    for (const child of children) {
      child.parent = clone;
    }
    result = clone;
  } else if (isDocument(node)) {
    const children = recursive ? cloneChildren(node.children) : [];
    const clone = new Document(children);
    for (const child of children) {
      child.parent = clone;
    }
    if (node["x-mode"]) {
      clone["x-mode"] = node["x-mode"];
    }
    result = clone;
  } else if (isDirective(node)) {
    const instruction = new ProcessingInstruction(node.name, node.data);
    if (node["x-name"] != null) {
      instruction["x-name"] = node["x-name"];
      instruction["x-publicId"] = node["x-publicId"];
      instruction["x-systemId"] = node["x-systemId"];
    }
    result = instruction;
  } else {
    throw new Error(`Not implemented yet: ${node.type}`);
  }
  result.startIndex = node.startIndex;
  result.endIndex = node.endIndex;
  if (node.sourceCodeLocation != null) {
    result.sourceCodeLocation = node.sourceCodeLocation;
  }
  return result;
}
function cloneChildren(childs) {
  const children = childs.map((child) => cloneNode2(child, true));
  for (let index = 1; index < children.length; index++) {
    children[index].prev = children[index - 1];
    children[index - 1].next = children[index];
  }
  return children;
}

// node_modules/domhandler/dist/index.js
var defaultOptions = {
  withStartIndices: false,
  withEndIndices: false,
  xmlMode: false
};
var DomHandler = class {
  /** The elements of the DOM */
  dom = [];
  /** The root element for the DOM */
  root = new Document(this.dom);
  /** Called once parsing has completed. */
  callback;
  /** Settings for the handler. */
  options;
  /** Callback whenever a tag is closed. */
  elementCB;
  /** Indicated whether parsing has been completed. */
  done = false;
  /** Stack of open tags. */
  tagStack = [this.root];
  /** A data node that is still being written to. */
  lastNode = null;
  /** Reference to the parser instance. Used for location information. */
  parser = null;
  /**
   * @param callback Called once parsing has completed.
   * @param options Settings for the handler.
   * @param elementCB Callback whenever a tag is closed.
   */
  constructor(callback, options, elementCB) {
    if (typeof options === "function") {
      elementCB = options;
      options = defaultOptions;
    }
    if (typeof callback === "object") {
      options = callback;
      callback = void 0;
    }
    this.callback = callback ?? null;
    this.options = options ?? defaultOptions;
    this.elementCB = elementCB ?? null;
  }
  onparserinit(parser) {
    this.parser = parser;
  }
  // Resets the handler back to starting state
  onreset() {
    this.dom = [];
    this.root = new Document(this.dom);
    this.done = false;
    this.tagStack = [this.root];
    this.lastNode = null;
    this.parser = null;
  }
  // Signals the handler that parsing is done
  onend() {
    if (this.done)
      return;
    this.done = true;
    this.parser = null;
    this.handleCallback(null);
  }
  onerror(error) {
    this.handleCallback(error);
  }
  onclosetag() {
    this.lastNode = null;
    const element = this.tagStack.pop();
    if (this.options.withEndIndices && this.parser) {
      element.endIndex = this.parser.endIndex;
    }
    if (this.elementCB)
      this.elementCB(element);
  }
  onopentag(name, attribs) {
    const type = this.options.xmlMode ? ElementType.Tag : void 0;
    const element = new Element2(name, attribs, void 0, type);
    this.addNode(element);
    this.tagStack.push(element);
  }
  ontext(data) {
    const { lastNode } = this;
    if (lastNode && lastNode.type === ElementType.Text) {
      lastNode.data += data;
      if (this.options.withEndIndices && this.parser) {
        lastNode.endIndex = this.parser.endIndex;
      }
    } else {
      const node = new Text2(data);
      this.addNode(node);
      this.lastNode = node;
    }
  }
  oncomment(data) {
    if (this.lastNode && this.lastNode.type === ElementType.Comment) {
      this.lastNode.data += data;
      return;
    }
    const node = new Comment2(data);
    this.addNode(node);
    this.lastNode = node;
  }
  oncommentend() {
    this.lastNode = null;
  }
  oncdatastart() {
    const text2 = new Text2("");
    const node = new CDATA2([text2]);
    this.addNode(node);
    text2.parent = node;
    this.lastNode = text2;
  }
  oncdataend() {
    this.lastNode = null;
  }
  onprocessinginstruction(name, data) {
    const node = new ProcessingInstruction(name, data);
    this.addNode(node);
  }
  handleCallback(error) {
    if (typeof this.callback === "function") {
      this.callback(error, this.dom);
    } else if (error) {
      throw error;
    }
  }
  addNode(node) {
    const parent = this.tagStack[this.tagStack.length - 1];
    const previousSibling = parent.children[parent.children.length - 1];
    if (this.options.withStartIndices && this.parser) {
      node.startIndex = this.parser.startIndex;
    }
    if (this.options.withEndIndices && this.parser) {
      node.endIndex = this.parser.endIndex;
    }
    parent.children.push(node);
    if (previousSibling) {
      node.prev = previousSibling;
      previousSibling.next = node;
    }
    node.parent = parent;
    this.lastNode = null;
  }
};

// node_modules/domutils/dist/index.js
var dist_exports2 = {};
__export(dist_exports2, {
  DocumentPosition: () => DocumentPosition,
  append: () => append,
  appendChild: () => appendChild,
  compareDocumentPosition: () => compareDocumentPosition,
  existsOne: () => existsOne,
  filter: () => filter,
  find: () => find,
  findAll: () => findAll,
  findOne: () => findOne,
  getAttributeValue: () => getAttributeValue,
  getChildren: () => getChildren,
  getElementById: () => getElementById,
  getElements: () => getElements,
  getElementsByClassName: () => getElementsByClassName,
  getElementsByTagName: () => getElementsByTagName,
  getElementsByTagType: () => getElementsByTagType,
  getFeed: () => getFeed,
  getInnerHTML: () => getInnerHTML,
  getName: () => getName,
  getOuterHTML: () => getOuterHTML,
  getParent: () => getParent,
  getSiblings: () => getSiblings,
  getText: () => getText,
  hasAttrib: () => hasAttrib,
  innerText: () => innerText,
  nextElementSibling: () => nextElementSibling,
  prepend: () => prepend,
  prependChild: () => prependChild,
  prevElementSibling: () => prevElementSibling,
  removeElement: () => removeElement,
  removeSubsets: () => removeSubsets,
  replaceElement: () => replaceElement,
  testElement: () => testElement,
  textContent: () => textContent,
  uniqueSort: () => uniqueSort
});

// node_modules/domutils/dist/querying.js
function filter(isMatch, node, shouldRecurse = true, limit = Number.POSITIVE_INFINITY) {
  return find(isMatch, Array.isArray(node) ? node : [node], shouldRecurse, limit);
}
function find(isMatch, nodes, shouldRecurse, limit) {
  const result = [];
  if (limit <= 0)
    return result;
  if (!shouldRecurse) {
    const searchedNodes = Array.isArray(nodes) ? nodes : [nodes];
    for (let index = 0; index < searchedNodes.length; index++) {
      const node = searchedNodes[index];
      if (!isMatch(node))
        continue;
      result.push(node);
      if (--limit <= 0)
        break;
    }
    return result;
  }
  const nodeStack = [Array.isArray(nodes) ? nodes : [nodes]];
  const indexStack = [0];
  while (true) {
    const top = nodeStack.length - 1;
    if (indexStack[top] >= nodeStack[top].length) {
      if (indexStack.length === 1) {
        return result;
      }
      nodeStack.pop();
      indexStack.pop();
      continue;
    }
    const element = nodeStack[top][indexStack[top]++];
    if (isMatch(element)) {
      result.push(element);
      if (--limit <= 0)
        return result;
    }
    if (hasChildren(element) && element.children.length > 0) {
      indexStack.push(0);
      nodeStack.push(element.children);
    }
  }
}
function findOne(isMatch, nodes, shouldRecurse = true) {
  const searchedNodes = Array.isArray(nodes) ? nodes : [nodes];
  for (const node of searchedNodes) {
    if (isTag2(node) && isMatch(node))
      return node;
    if (!(shouldRecurse && hasChildren(node)))
      continue;
    const { children } = node;
    if (children.length > 0) {
      const found = findOneNested(isMatch, children, 1);
      if (found)
        return found;
    }
  }
  return null;
}
function findOneNested(isMatch, nodes, depth) {
  if (depth > 256) {
    const root = nodes[Symbol.iterator]();
    const stack = [{ iterator: root, next: root.next }];
    let found = null;
    let failure;
    try {
      while (stack.length > 0) {
        const list = stack.pop();
        const next = Reflect.apply(list.next, list.iterator, []);
        if (next.done)
          continue;
        const node = next.value;
        stack.push(list);
        if (isTag2(node) && isMatch(node)) {
          found = node;
          break;
        }
        if (!hasChildren(node))
          continue;
        const { children } = node;
        if (children.length > 0) {
          const iterator = children[Symbol.iterator]();
          stack.push({ iterator, next: iterator.next });
        }
      }
    } catch (error) {
      failure = { error };
    }
    while (stack.length > 0) {
      try {
        stack.pop()?.iterator.return?.();
      } catch (error) {
        failure ??= { error };
      }
    }
    if (failure)
      throw failure.error;
    return found;
  }
  for (const node of nodes) {
    if (isTag2(node) && isMatch(node)) {
      return node;
    }
    if (!hasChildren(node))
      continue;
    const { children } = node;
    if (children.length > 0) {
      const found = findOneNested(isMatch, children, depth + 1);
      if (found)
        return found;
    }
  }
  return null;
}
function existsOne(isMatch, nodes) {
  return findOne(isMatch, nodes) !== null;
}
function findAll(isMatch, nodes) {
  const result = [];
  const nodeStack = [Array.isArray(nodes) ? nodes : [nodes]];
  const indexStack = [0];
  while (true) {
    const top = nodeStack.length - 1;
    if (indexStack[top] >= nodeStack[top].length) {
      if (nodeStack.length === 1) {
        return result;
      }
      nodeStack.pop();
      indexStack.pop();
      continue;
    }
    const element = nodeStack[top][indexStack[top]++];
    if (isTag2(element) && isMatch(element))
      result.push(element);
    if (hasChildren(element) && element.children.length > 0) {
      indexStack.push(0);
      nodeStack.push(element.children);
    }
  }
}

// node_modules/domutils/dist/traversal.js
function getChildren(element) {
  return hasChildren(element) ? element.children : [];
}
function getParent(element) {
  return element.parent || null;
}
function getSiblings(element) {
  const parent = getParent(element);
  if (parent != null)
    return getChildren(parent);
  const siblings = [element];
  let { prev, next } = element;
  while (prev != null) {
    siblings.push(prev);
    ({ prev } = prev);
  }
  if (siblings.length > 1)
    siblings.reverse();
  while (next != null) {
    siblings.push(next);
    ({ next } = next);
  }
  return siblings;
}
function getAttributeValue(element, name) {
  const { attribs } = element;
  return attribs != null && Object.hasOwn(attribs, name) ? attribs[name] : void 0;
}
function hasAttrib(element, name) {
  const { attribs } = element;
  return attribs != null && Object.hasOwn(attribs, name) && attribs[name] != null;
}
function getName(element) {
  return element.name;
}
function nextElementSibling(element) {
  let { next } = element;
  while (next !== null && !isTag2(next))
    ({ next } = next);
  return next;
}
function prevElementSibling(element) {
  let { prev } = element;
  while (prev !== null && !isTag2(prev))
    ({ prev } = prev);
  return prev;
}

// node_modules/domutils/dist/legacy.js
var Checks = {
  tag_name(name) {
    if (typeof name === "function") {
      return (element) => isTag2(element) && name(element.name);
    }
    if (name === "*") {
      return isTag2;
    }
    return (element) => isTag2(element) && element.name === name;
  },
  tag_type(type) {
    if (typeof type === "function") {
      return (element) => type(element.type);
    }
    return (element) => element.type === type;
  },
  tag_contains(data) {
    if (typeof data === "function") {
      return (element) => isText(element) && data(element.data);
    }
    return (element) => isText(element) && element.data === data;
  }
};
function getAttribCheck(attrib, value) {
  if (typeof value === "function") {
    return (element) => isTag2(element) && /*
     * Absent attributes are passed as `undefined`, although the declared parameter type is `string`.
     * TODO(next major): Type the parameter of attribute predicates in `TestElementOpts` as `string | undefined`.
     */
    value(getAttributeValue(element, attrib));
  }
  return (element) => isTag2(element) && getAttributeValue(element, attrib) === value;
}
function combineFuncs(isFirstMatch, isSecondMatch) {
  return (element) => isFirstMatch(element) || isSecondMatch(element);
}
function compileTest(options) {
  const funcs = Object.entries(options).map(([key, value]) => Object.hasOwn(Checks, key) ? Checks[key](value) : getAttribCheck(key, value));
  return funcs.length === 0 ? null : funcs.reduce(combineFuncs);
}
function testElement(options, node) {
  const test = compileTest(options);
  return test ? test(node) : true;
}
function getElements(options, nodes, shouldRecurse, limit = Number.POSITIVE_INFINITY) {
  const test = compileTest(options);
  return test ? filter(test, nodes, shouldRecurse, limit) : [];
}
function getElementById(id, nodes, shouldRecurse = true) {
  if (!Array.isArray(nodes))
    nodes = [nodes];
  return findOne(getAttribCheck("id", id), nodes, shouldRecurse);
}
function getElementsByTagName(tagName, nodes, shouldRecurse = true, limit = Number.POSITIVE_INFINITY) {
  return filter(Checks["tag_name"](tagName), nodes, shouldRecurse, limit);
}
function getElementsByClassName(className, nodes, shouldRecurse = true, limit = Number.POSITIVE_INFINITY) {
  return filter(getAttribCheck("class", className), nodes, shouldRecurse, limit);
}
function getElementsByTagType(type, nodes, shouldRecurse = true, limit = Number.POSITIVE_INFINITY) {
  return filter(Checks["tag_type"](type), nodes, shouldRecurse, limit);
}

// node_modules/domutils/node_modules/dom-serializer/node_modules/entities/dist/decode-codepoint.js
var c12 = [
  8364,
  0,
  8218,
  402,
  8222,
  8230,
  8224,
  8225,
  710,
  8240,
  352,
  8249,
  338,
  0,
  381,
  0,
  0,
  8216,
  8217,
  8220,
  8221,
  8226,
  8211,
  8212,
  732,
  8482,
  353,
  8250,
  339,
  0,
  382,
  376
];
function isInvalidCodePoint2(codePoint) {
  return codePoint === 0 || codePoint >= 55296 && codePoint <= 57343 || codePoint > 1114111;
}
function replaceCodePoint2(codePoint) {
  if (isInvalidCodePoint2(codePoint)) {
    return 65533;
  }
  if (codePoint >= 128 && codePoint <= 159) {
    return c12[codePoint - 128] || codePoint;
  }
  return codePoint;
}
function codePointToString2(codePoint) {
  return codePoint - 1 >>> 0 < 127 || codePoint - 160 >>> 0 < 55136 ? String.fromCharCode(codePoint) : String.fromCodePoint(replaceCodePoint2(codePoint));
}

// node_modules/domutils/node_modules/dom-serializer/node_modules/entities/dist/generated/decode-data-html.js
var htmlDecodeData = ["Q=\xA8`p0AEligMPacutebrevecircyfrgravelphamacrndogonpfpplyFunctionringscrsigntildeumlBackslashrvwedcyecausernoullistafropfrevescrumpeqCHcyOPYacutepitalDifferentialDyleyscaronedilirconintdotedillanterDotfrhiircleDotMinusPlusTimeslockwiseContourIntegralseCurlyDoubleQuoteQuoteolonengruentinttourIntegralpfroductunterClockwiseContourIntegralrossscrupCapDDotrahdJcyScyZcyaggerrrshvcaronyeltafriacriticalAcuteDotubleAcuteGraveTildemondfferentialDopftDotEqualubleContourIntegralDotwnArrowLeftArrowRightArrowTeeongLeftArrowRightArrowRightArrowRightArrowTeeUpArrowDownArrowVerticalBarwnArrowBarUpArrowBreveLeftRightVectorTeeVectorVectorBarRightTeeVectorVectorBarTeeArrowarrowscrtrokENGTHacutecaronircydotfrgravelementmacrptySmallSquareVerySmallSquareogonpfpsilonqualTildeilibriumscrimtaumlxistsponentialEFcyfrilledSmallSquareVerySmallSquareopfrAlluriertrfscrGJcyTammadbrevecedilircydotfrgopfreaterEqualLessFullEqualGreaterLessSlantEqualTildescrtHARDcyacektcircfrilbertSpaceopfrizontalLinescrtrokumpDownHumpEqualIEcyJligOcyacutecircydotfrgravemacrginaryIpliesntegralrsectionvisibleCommaTimesogonpftascrtildeukcymlJcircyfropfscrercyukcyKHcyJcyappacedilyfropfscrLJcyTacutembdangplacetrfrrcaronedilyeftAngleBracketrrowBarRightArrowCeilingDoubleBracketwnTeeVectorVectorBarFloorRightArrowVectorTeeArrowVectorriangleBarEqualUpDownVectorTeeVectorVectorBarVectorBararrowrightarrowssEqualGreaterFullEqualGreaterLessSlantEqualTildefrleftarrowmidotongLeftArrowRightArrowRightArrowleftarrowrightarrowrightarrowpfwerLeftArrowRightArrowscrhtroktMapcyediumSpacellintrffrinusPlusopfscruNJcyacutecaronedilyegativeMediumSpaceThickSpacenSpaceVeryThinSpacestedGreaterGreaterLessLesswLinefroBreaknBreakingSpacepftCongruentupCapDoubleVerticalBarElementqualTildexistsGreaterEqualFullEqualGreaterLessSlantEqualTildeHumpDownHumpEqualLeftTriangleBarEqualssEqualGreaterLessSlantEqualTildeNestedGreaterGreaterLessLessPrecedesEqualSlantEqualReverseElementightTriangleBarEqualSquareSubsetEqualpersetEqualubsetEqualcceedsEqualSlantEqualTildepersetEqualTildeEqualFullEqualTildeVerticalBarscrtildeuOEligacutecircydblacfrgravemacregaicronopfpenCurlyDoubleQuoteQuoterscrlashtildemesumlverBarraceketParenthesisPartialDcyfrhiilusMinusoincareplanepfrecedesEqualSlantEqualTildeimeoductportionalscriQUOTfropfscrRBarrEGacutengrrtlcaronedilyeverseElementquilibriumUpEquilibriumfrhoightAngleBracketrrowBarLeftArrowCeilingDoubleBracketwnTeeVectorVectorBarFloorTeeArrowVectorriangleBarEqualUpDownVectorTeeVectorVectorBarVectorBararrowopfundImpliesrightarrowscrhuleDelayedSHCHcycyOFTcyacutecaronedilircyfrhortDownArrowLeftArrowRightArrowUpArrowigmamallCircleopfqrtuareIntersectionSubsetEqualpersetEqualUnionscrtarubsetEqualcceedsEqualSlantEqualTildehThatmpersetEqualsetTHORNRADESHcycyabucaronedilyfrhereforetaickSpacenSpaceildeEqualFullEqualTildeopfripleDotscrtrokUacuterrocirbrcyevecircydblacfrgravemacrnderBarraceketParenthesisionPlusogonpfpArrowBarDownArrowDownArrowEquilibriumTeeArrowarrowdownarrowperLeftArrowRightArrowsilonringscrtildeumlVDashbarcydashleerbarticalBarLineSeparatorTildeyThinSpacefropfscrvdashWcircedgefropfscrXfriopfscrYAcyIcyUcyacutecircyfropfscrumlZHcyacutecaronydoteroWidthSpacetafropfscraacutebrevecEdircuteyeligfrgravelefsymphphamacrlgpndanddslopevgelemsdaabcdefghrtvbdsphtzarrogonpfpEacireidosproxeqringscrtympeqtildeumlwconintintbNotackcongepsilonprimesimeqrveewedgebrktbrkcongydquoecausemptyvpsirnoutahweenfrigcapircupodotplustimessqcuptartriangledownupuplusveewedgekarowlacklozengesquaretriangledownleftrightnkk12434ocknequivotopfttomwtiexDLRlrHDUduULRlrVHLRhlrboxdLRlrhDUduminusplustimesuLRlrvHLRhlrprimerevevbarscremiimeolbhsubulletmpEeqcacutepandbrcupcapupdotsretoncapsronedilircupssmdotedilmptyvnterdotfrhcyeckmarkiirEceqlearrowleftrightdRSastcircdashefnintmidscirlubsuitoloneqmmatpfnlementxesngdotintpfrodysrrarrossscrubepetdotudarrlreprsclarrppbrcapcapupdotorsrarrmlyeqprecsuccveewedgerenvearrowleftrightveewedwconintintylctydArrHaraggerlethrrshvbkarowlaccaronydaggerrrotseqegltamptyvfishtrharlriamondsuitsegammasinvideontimesonxjcylcornropollarpfteqdotminusplussquareublebarwedgewnarrowdownarrowsharpoonleftrightrbkarowcornropscryoltroktdotrifuarrharwanglezcyigrarreDDototacutestercaronircolonydotefDotrgravesdotlinterslsdotmacrptysetvsp134ngspogonpfparsllussilonvqcircolonsimlantgtrlessualsestivDDvparslrDotarrscrdotimtahumlroxclistpectationonentialefallingdotseqcyemalefiligligligriligjliglatligtnsnofopfrallkvpartintrac123456823534584556878slownscrgElacutemmadpbrevecircydotelqqslantsccdotollesfrggimeljcylEajnEapproxeqqsimopfravescrimeltccirdotlParquestrapproxrrdoteqlessqlesslesssimvertneqqnEhArrairsplfmiltrdcyrcirwbarcirceartsuitlliprconfrksearowwarowoarrmthtokleftarrowrightarrowpfrbarscrlashtrokybullpheniacutecircyecyxclffrgraveiiintntnfinotajligmacrgelinepartthofpedncarefintieodottcalegersrcallarhkprodocygonpftaprodquestscrinEdotsvvtildeukcymljcircyfrmathopfscrercyukcykappavcedilyfrgreenhcyjcyopfscrlAarrrrtailBarrEgHaracuteemptyvgranmbdangdlepquorrbfsfshklpplsimtltailesbarrbrkracekkeslducaronedililubydcaquorrdharusharsheftarrowtailharpoondownupleftarrowsrightarrowsharpoonssquigarrowthreetimesgqqslantsccdotorgessapproxdoteqgtrqgtrgtrsimfishtloorrgEhardulblkjcylarrcornerhardtrimidotoustachenEapproxeqqsimoangrrbrkngleftarrowrightarrowmapstorightarrowoparrowleftrightparflustimeswastbarzengefparltrarrcornerhardmtrisaquocrhimegqbuortroktccirdothreeimeslarrquestrPariefurdsharuharvertneqqnEmDDotacrletesepstodownleftuprkercommaydasheasuredanglefrhoicrodastcirdotnusbdulcpdrnplusodelspfpscrtposultimapmapnGgtvLeftarrowrightarrowltvRightarrowVDashdashablacutengpEidosproxturalsbspumpecapronedilongdotupydasheArrarhkrowdotquivsearimxistsfrgEeqqslantssimtrhArrarrparisdvjcylArrEarrdreftarrowrightarrowqqslantsssimtriemidopftinEdotvabcnivabcparallelsltolintrcueeceqrArrarrcwightarrowtriesccueerhortmidparallelimeqmidparqsubepeubEeseteqqcceqpEeseteqqtglildelgrianglelefteqrightequmerospvDashHarrapdashgetinfinlArretrierArrtriesimwArrarhkrownearoSacutestcircydashblacivotsoldeligfcirrgonravethbarmintlarrcirrossinetmacregaicrondnusopfparerplusrarrderoffmigoforslopevscrlasholtildemesasumlvbarparallelsimltcyercntiodmilptenkfrhivmmatoneitchforkvlanckhkvusacirbcirdouemnsimtwomointintpfundrEapcueecapproxcurlyeqeqnapproxeqqsimsimimesnEapsimodfalarlinesurfptosimurelscriuncspqfrintopfprimescruaternionsintesteqotrAarrrrtailBarrHaraceutedicemptyvngdelequorrapbfscfshklpplsimtlwtailionalsbarrbrkracekkeslducaronedililubydcaldharquorshealinepartsctgfishtloorrhardulovightarrowtailharpoondownupleftarrowsharpoonsrightarrowssquigarrowthreetimesngsingdotseqlarrharmmoustachenmidoangrrbrkparflustimespargtpolintrarrsaquocrhqbuorthreeimesriefltriuluharxsacutebquocEaproncueedilircnEapsimpolintsimydotbeeArrarhkrowctmiswartminusnxtfrownharpchcyyortmidparallelyigmafvmdoteqgElEneplusrarrlarrmallsetminusshpeparslidletesoftcylbarpfpadesuitrqcapsupssubeseteqpesetequareffrarrscretmnmiletarftarfraightepsilonphinsubEdotedotmultnEeplusrarrseteqqneqqimubpccapproxcurlyeqeqnapproxeqqsimsimmngp123EdotsubedothsolublarrmultnEeplusseteqqneqqimubpwArrarhkrownwarzligtargetubrkcaronedilydotelrecfrhere4foretasymvickapproxsimnspkapsimornildemesbardntoeapbotcirforksaprimeradeiangledownlefteqqrighteqdoteminusplussbtimepeziumscryhcytrokwixtoheadleftarrowrightarrowuArrHaracuterrbrcyevecircydarrblacharfishtrgraveharlrblklcornerroptrimacrlogonpfparrowdownarrowharpoonleftrightlussihlonuparrowsrcornerropingtriscrtdotilderifuarrmlwanglevArrBarvDashangrtrepsilonkappanothingphiiroptorhosigmaubsetneqqpsetneqqthetariangleleftrightcydasheebareqlliprbartfrltrinsubpopfproprtriscrubnEepnEezigzagwcircedbargeqierpfropfpreathscrxcapircupdtrifrhArrarrilArrarrmapnisodotpflustimerArrarrscrqcupuplustriveewedgeyacuteycircyenfricyopfscrucymlzacutecaronydoteetrftafrhcyigrarropfscrwjnjC(D%D($(D'%$$ED($'$'$%$'%E$/D'$F%'D(D&#,%%&&$%$)%+%%$E$F$'$&$(#'D&$(%$&4%($(E'%&%($&$)%*$%$%$+)()')($:&5-($'($%*&&&/%%&)%@$'$F$%&&#%%)$&$&$&$(%%%&$(%$$%&%$E$2.&0,.(.(&'%.$F%$&&&(%6)&+*),---&*/1---)-.&)*+,).%*,&,*'('2+,+)1&'1,)2&'&*('($F%'#&D%D($(E&%$$&$ED($)$'%1(2$'%E$)$'((&+$&%%$%D&$(%-#&$E$3)2$F%'%+$&#'D$$'($$($(%&%$$&$E$$$F$./'*,***'*-*($F$$#)$'%$$'$%$.$&%/$&%'$.'(#'$'$&D(D'%$$&$%D($$%&&*%($%&('+%/,($'%E%%$&$($'E%#(%$$E$F$F%'$'#'$&$'$(%$$E$F$F#'D$$(%'%%%+%%$(%'%$$2(',&,-'*'0).+)1&'('-,)'&*(*)(*/&/('/),))/&')-&'('-%1','*'''-'($E$$%+$($/+-'-',+-'-%E%/(-$&%$%'$$#&$%$-%*$E$+$F$&$$#'$($(%'%$$5+-.)+0%5)+%($E$)%1%%%$&,'(&4&*''+H'(&*-(-L-J-'-M-(&O*H&/2F2((%*(***G*M*(&W,K&+.H.-&1'/3F3(&O2(.I4('H,(().H.-.H(I.(&(+(+,+(&.$FD($$#(D(D'%$$($ED($'%&%($F$6,($$$FE'D(&&D&$)('+&'.#+$%$E$%$$$+$/%%$$%)+(+-+(%&%(&*-%$F%$C'$E$&$F#(D%$(%%%%'%$(%'%$$$%/+-*0$%$%$3)'-&-,(*(0*.,)2&(((&+(+))*0&0((/*,*)0&().&(($&%-$-$&%$$-#)%%$($($$%'%'%&%$$E$0(,(-(*$'$-$F$&%')/))/(+)1()($F$&$%&&)(%)+(+-+(&(%$%$&(+(&&C($'$'%%$%%$$(%'%$$E$+&%%K&)$'(((,(($F$+$F%'C)%%''$'&&D'%$$($ED($'$*)',&(.%&('$'%E$)*&*,%,%.%&((%(%,%/(-%%'&$'$F$(D&#($&$%$'($$%%'&$'*+'+,+(&-$E$F$F$(#($'$E$F$F#F$$$F$F#'$&$&D($'%$$E$F$F$&#'$($(%$$&$0%%$%$&$FC)$($$%D%$E&E&%$D'$$%DD($)&%%&$'&%E$$%&&&$&(&$%$&$&%&&)%*$*$*$*$*$*$*$&%(%*$&&'$&'$'%E$$%$%'%$%%%%%')%D'$F%$%&(%D(D&$*%&#'$*'*'('&*%%'&&)%$&''$'%$$'$()$%(%&%'%%&$&'$E$('&'%&''''(&('&&/.%&(&&&($($.()(+0'0'0(&%%&'$&%%&$E&G%%$F%$&&%'%&'$'$'$&$'$'$'$'$&%'$'$'$&$'$'$'$'$'$'$&&&%'$'$'$&$'$'$'$'$&(&'&(&%'$'$'$&$'$'$'$'$'$'$$($'E'$F%&%%'$%%'$''$&'%%%'$'$($#)%$&&&(&&'%&&&D%&&%$'&&E'%&%&(%$&D'%(E%'($E$&%&('%$$%&$&$'%'..()%*$*&*'*'&$&(&&&'$'(&$'($)$%&($&$'%'))&%%'&&&%E&&F$'%$'%&$F%%'$&$'$$'$))$%&&%%')$%$&(&&'%&&&%&D%')$&+*'(&((F&&.-(%&%&$*%&$(#'$&$(%'%%%%'$$)%&$(%$$$%(&%%(D%%&%($(%D$''$$&'&*''$%$%(%&%$F&)*&&$&$(&&$(%E%$&%(&&(&'&)%/%*'-'..($*%'&&$F&$%%%'$'%%'$$'%&$)$&%)#(%%D(%'$(%%G$%'%$$&$$$'%D$$E'%$&&$$%)%$%$&&$'%&(&($%%'%($$%%%$'%E$&'%%&%%'&'$$(&'%&&**'%'&&&%(%%)$'%&$&%&%%$%E$D&%%$&%&%,&,#0$%$($(%&&&%D$'$G$&%&%&$&$F%'&$'$$*D(($H$($($($'%($G%($($'%'%($'%&%%&$F#%%$$(%&($%$$($'%$$&$$%$%$&$&(%$&%&&)$*$&D'%$E$$%$$'$&$$%$%$%$$%%%''%$&$'$%&$F$'$&%%'$'$D$%%&%%&%'%(%*'%&&&)((&'&&$K%E#'$(%%%'%'&$'&'$$&$'$()&%'%'$E$*&($'%'%.'-%E%'$F%'%'$(%'C)$$E&%$$&E&$%%DD($$%'&%%'%&$'$'&%''''&%%%%&$$%'%&(&%'%$&&&(''&(&'$&%&%E%%$'D($F%%'$'&'$($'$$$%'$'E%#(%$$E$'$F$F%'$'#(($$(%$$E$($&$&$F$F#(%%%'$'$$%$$&$(%)%'%'%%'$'%%$E&%%'$(%'%'%'%'%'&'%%$&&&$'D$'%&%'($&%'&)$$(%'&%%%%$$&%&($%(&(%%$$%*,''..%'-'-1$,+,-'-%$%$&$&(%$&%&&)$*$&D'%&*'&'()''&'&$(%'%D$$%$$''$($%&$&$$%&%)%'%&$(%')'$%%%''%$&$'$%&$'&%%&%.+-')'-%.,(%&&D&&%(%'&&%$&'&$$&'%$'%)%&($%$%&$(%E%$%%'$'$%%&%($%'D$%%&%%&%'%'%'%(%'&$'$'$$*&'$K%E#(D&%%&$'&%$&&)')')%%'$(%$$'$/$E$%D'%$&&&&F&%&($($)$$&%%$($(%E$$$F%'$$%)%&#F%D&D$,(-%D%D&D$-$(%'$'%'%E%$&D&E&%&'%&(%*$D&%F(D$&&&%'%&(F%%%$$'$$%&%''$(%%F%'%'&E%')$$E$E%$&$'D'H&D%&%$&$$'%&%&$$%$&$%$$&$'%D%&%%%$&*(-&$'D'H&D'$%&%$&%($$&$FE$&%(D(F(%)$)$&%(%)$)$$&'('E'D%(%$&&&D'$(E$'%&(D(D%,%&($$%&&&D&D%*)+%%'$($%&%&%((%%%'D'$'F*%,D&%(E&$'D'$'F*%,D$&E'%%%.0%,(1%$$%$&&&%$(%'%E%'%E&D%(%'&D&D'F%'&G%F$'%''$(%%'#%D(%%$&G$%$$'%'%%%%%'$'$'%D$&E'%$$'%$$&$'%&&'%&%$$'%&%(&$&&$F$&%&%&$$%&%$&%(%F$F$%'%%%(%$$&E'%%D(&&)%D&$'#&F$''&&'$&$$%$(&&&&&$&'$E$%&$%'%&$$%*%$$()$'%%%'''$'&'%($'$G%'&'&$$$*%EE&$$%$%%%&%$&$')'*'%'*(&(&'&%&($%%&%&&%%&(''''&$'%%&%'$F%$$(#F$&$F$($F$-'&%&(%E%#(%%%'$'$&$F&&%&%)%%'$'$'%E&%%'%'$(%'$'%'%'%'%'&'%'$%'&%('$'%&%'($&%'&)$$(%'&%%%%$$&%(%&($%%$&'&'''$%%E$$(%'%D$''$($%$&$$,-'(./%(-,+(.(-(-%%%-$'%&%$$()'$'$'&%%&%&&D&&%($&'%%)$'$(%E%$%%&%($$(%'%%'$'$''$)$$#)$'$$%$%%&&%&%$&&%&%%&%&&%)%&%$$&'$'$$'%''$(%E%%%%'%)'$%%$E&&$'%'&$%)(+E$$'($($%$&&&$'$&$'$&$'$&%&'&'$'$/&&%)%%&%%$&$'D$(%$&$'%%E$()&&$$'(D&%(D%&($(&+%'$($(&+%%$&&($&$$'$F%'%'%'$&'$%0+&&%$%&$&&&$'&&'&%'$&'&'&&)%+$)&,$'%'%($%%')'*'%'*(&(&'&%$%%%$F$F$F$&$&&'&&$'&&'(%&'&'&%'$&'&&)%+$)&,$'%'%($$'%''$(%%'D'#)%$$&$(%'%$$&$($E$(('&%(&($%,(&&&%&&&E&$'E&($)%($%%$&%$&&&&&D'&%%$($'%)+'+'/%+$+(0%&&&$&(&'&%&'%)$F&$%&%'$'%1*-#'$&D(%%$'&&D'%$$'%'%&$(%DD($''$%&$()%&&%&$'E$$'%E$)%,%.,(%&%%'$'&%+$()%&&%&%&$F$'%'%%'$$'E%$)#'$&'$$'$(%+&(&*&&'$'(&$'%&('K/D(J/D&('..($%$'$%&&&%%'%'&$$E$'$G'D$F$'$'$F%G(D&F(D$)#($(&%($%'$E$F$$$$%'$F#'%&%%$'$E$'%&$$$'%&$&$&$'%E&&%'$'%&$F%'$(%&$&$(C)&$$'%$D%$E$&$F$F$&E%#)$(%$$&$(%%$E$&$)$F$F$%%%0@0000H8H40H000047P00P@001000@0B0HP@:H9T8P000LB8d@800@I0<110000QQ8400P10030005940@410020000Q02000@0200000@P0101@8000440400000000808000000000@00000000P`0000000040400@0004<000000000008000030000000000P020T400020@0@00000000000000000000000000P0000000400400000400220080000100000000000000000P000000000000P000000@00402000000000@00000000000000000000040000000000000", '\xC6&\xC1\u0102\xC2\u0410\u{1D504}\xC0\u0391\u0100\u2A53\u0104\u{1D538}\u2061\xC5\u{1D49C}\u2254\xC3\xC4\u2216\u2AE7\u2306\u0411\u2235\u212C\u0392\u{1D505}\u{1D539}\u02D8\u212C\u224E\u0427\xA9\u0106\u22D2\u2145\u212D\u010C\xC7\u0108\u2230\u010A\xB8\xB7\u212D\u03A7\u2299\u2296\u2295\u2297\u2232\u201D\u2019\u2237\u2A74\u2261\u222F\u222E\u2102\u2210\u2233\u2A2F\u{1D49E}\u22D3\u224D\u2145\u2911\u0402\u0405\u040F\u2021\u21A1\u2AE4\u010E\u0414\u2207\u0394\u{1D507}\xB4\u02D9\u02DD`\u02DC\u22C4\u2146\u{1D53B}\xA8\u20DC\u2250\u222F\xA8\u21D3\u21D0\u21D4\u2AE4\u27F8\u27FA\u27F9\u21D2\u22A8\u21D1\u21D5\u2225\u2193\u2913\u21F5\u0311\u2950\u295E\u21BD\u2956\u295F\u21C1\u2957\u22A4\u21A7\u21D3\u{1D49F}\u0110\u014A\xD0\xC9\u011A\xCA\u042D\u0116\u{1D508}\xC8\u2208\u0112\u25FB\u25AB\u0118\u{1D53C}\u0395\u2A75\u2242\u21CC\u2130\u2A73\u0397\xCB\u2203\u2147\u0424\u{1D509}\u25FC\u25AA\u{1D53D}\u2200\u2131\u2131\u0403>\u0393\u03DC\u011E\u0122\u011C\u0413\u0120\u{1D50A}\u22D9\u{1D53E}\u2265\u22DB\u2267\u2AA2\u2277\u2A7E\u2273\u{1D4A2}\u226B\u042A\u02C7^\u0124\u210C\u210B\u210D\u2500\u210B\u0126\u224E\u224F\u0415\u0132\u0401\xCD\xCE\u0418\u0130\u2111\xCC\u2111\u012A\u2148\u21D2\u222C\u222B\u22C2\u2063\u2062\u012E\u{1D540}\u0399\u2110\u0128\u0406\xCF\u0134\u0419\u{1D50D}\u{1D541}\u{1D4A5}\u0408\u0404\u0425\u040C\u039A\u0136\u041A\u{1D50E}\u{1D542}\u{1D4A6}\u0409<\u0139\u039B\u27EA\u2112\u219E\u013D\u013B\u041B\u27E8\u2190\u21E4\u21C6\u2308\u27E6\u2961\u21C3\u2959\u230A\u2194\u294E\u22A3\u21A4\u295A\u22B2\u29CF\u22B4\u2951\u2960\u21BF\u2958\u21BC\u2952\u21D0\u21D4\u22DA\u2266\u2276\u2AA1\u2A7D\u2272\u{1D50F}\u22D8\u21DA\u013F\u27F5\u27F7\u27F6\u27F8\u27FA\u27F9\u{1D543}\u2199\u2198\u2112\u21B0\u0141\u226A\u2905\u041C\u205F\u2133\u{1D510}\u2213\u{1D544}\u2133\u039C\u040A\u0143\u0147\u0145\u041D\u200B\u200B\u200B\u200B\u226B\u226A\n\u{1D511}\u2060\xA0\u2115\u2AEC\u2262\u226D\u2226\u2209\u2260\u2242\u0338\u2204\u226F\u2271\u2267\u0338\u226B\u0338\u2279\u2A7E\u0338\u2275\u224E\u0338\u224F\u0338\u22EA\u29CF\u0338\u22EC\u226E\u2270\u2278\u226A\u0338\u2A7D\u0338\u2274\u2AA2\u0338\u2AA1\u0338\u2280\u2AAF\u0338\u22E0\u220C\u22EB\u29D0\u0338\u22ED\u228F\u0338\u22E2\u2290\u0338\u22E3\u2282\u20D2\u2288\u2281\u2AB0\u0338\u22E1\u227F\u0338\u2283\u20D2\u2289\u2241\u2244\u2247\u2249\u2224\u{1D4A9}\xD1\u039D\u0152\xD3\xD4\u041E\u0150\u{1D512}\xD2\u014C\u03A9\u039F\u{1D546}\u201C\u2018\u2A54\u{1D4AA}\xD8\xD5\u2A37\xD6\u203E\u23DE\u23B4\u23DC\u2202\u041F\u{1D513}\u03A6\u03A0\xB1\u210C\u2119\u2ABB\u227A\u2AAF\u227C\u227E\u2033\u220F\u2237\u221D\u{1D4AB}\u03A8"\u{1D514}\u211A\u{1D4AC}\u2910\xAE\u0154\u27EB\u21A0\u2916\u0158\u0156\u0420\u211C\u220B\u21CB\u296F\u211C\u03A1\u27E9\u2192\u21E5\u21C4\u2309\u27E7\u295D\u21C2\u2955\u230B\u22A2\u21A6\u295B\u22B3\u29D0\u22B5\u294F\u295C\u21BE\u2954\u21C0\u2953\u21D2\u211D\u2970\u21DB\u211B\u21B1\u29F4\u0429\u0428\u042C\u015A\u2ABC\u0160\u015E\u015C\u0421\u{1D516}\u2193\u2190\u2192\u2191\u03A3\u2218\u{1D54A}\u221A\u25A1\u2293\u228F\u2291\u2290\u2292\u2294\u{1D4AE}\u22C6\u22D0\u22D0\u2286\u227B\u2AB0\u227D\u227F\u220B\u2211\u22D1\u2283\u2287\u22D1\xDE\u2122\u040B\u0426	\u03A4\u0164\u0162\u0422\u{1D517}\u2234\u0398\u205F\u200A\u2009\u223C\u2243\u2245\u2248\u{1D54B}\u20DB\u{1D4AF}\u0166\xDA\u219F\u2949\u040E\u016C\xDB\u0423\u0170\u{1D518}\xD9\u016A_\u23DF\u23B5\u23DD\u22C3\u228E\u0172\u{1D54C}\u2191\u2912\u21C5\u2195\u296E\u22A5\u21A5\u21D1\u21D5\u2196\u2197\u03D2\u03A5\u016E\u{1D4B0}\u0168\xDC\u22AB\u2AEB\u0412\u22A9\u2AE6\u22C1\u2016\u2016\u2223|\u2758\u2240\u200A\u{1D519}\u{1D54D}\u{1D4B1}\u22AA\u0174\u22C0\u{1D51A}\u{1D54E}\u{1D4B2}\u{1D51B}\u039E\u{1D54F}\u{1D4B3}\u042F\u0407\u042E\xDD\u0176\u042B\u{1D51C}\u{1D550}\u{1D4B4}\u0178\u0416\u0179\u017D\u0417\u017B\u200B\u0396\u2128\u2124\u{1D4B5}\xE1\u0103\u223E\u223E\u0333\u223F\xE2\xB4\u0430\xE6\u2061\u{1D51E}\xE0\u2135\u2135\u03B1\u0101\u2A3F&\u2227\u2A55\u2A5C\u2A58\u2A5A\u2220\u29A4\u2220\u2221\u29A8\u29A9\u29AA\u29AB\u29AC\u29AD\u29AE\u29AF\u221F\u22BE\u299D\u2222\xC5\u237C\u0105\u{1D552}\u2248\u2A70\u2A6F\u224A\u224B\'\u2248\u224A\xE5\u{1D4B6}*\u2248\u224D\xE3\xE4\u2233\u2A11\u2AED\u224C\u03F6\u2035\u223D\u22CD\u22BD\u2305\u2305\u23B5\u23B6\u224C\u0431\u201E\u2235\u2235\u29B0\u03F6\u212C\u03B2\u2136\u226C\u{1D51F}\u22C2\u25EF\u22C3\u2A00\u2A01\u2A02\u2A06\u2605\u25BD\u25B3\u2A04\u22C1\u22C0\u290D\u29EB\u25AA\u25B4\u25BE\u25C2\u25B8\u2423\u2592\u2591\u2593\u2588=\u20E5\u2261\u20E5\u2310\u{1D553}\u22A5\u22A5\u22C8\u2557\u2554\u2556\u2553\u2550\u2566\u2569\u2564\u2567\u255D\u255A\u255C\u2559\u2551\u256C\u2563\u2560\u256B\u2562\u255F\u29C9\u2555\u2552\u2510\u250C\u2500\u2565\u2568\u252C\u2534\u229F\u229E\u22A0\u255B\u2558\u2518\u2514\u2502\u256A\u2561\u255E\u253C\u2524\u251C\u2035\u02D8\xA6\u{1D4B7}\u204F\u223D\u22CD\\\u29C5\u27C8\u2022\u2022\u224E\u2AAE\u224F\u224F\u0107\u2229\u2A44\u2A49\u2A4B\u2A47\u2A40\u2229\uFE00\u2041\u02C7\u2A4D\u010D\xE7\u0109\u2A4C\u2A50\u010B\xB8\u29B2\xA2\xB7\u{1D520}\u0447\u2713\u2713\u03C7\u25CB\u29C3\u02C6\u2257\u21BA\u21BB\xAE\u24C8\u229B\u229A\u229D\u2257\u2A10\u2AEF\u29C2\u2663\u2663:\u2254\u2254,@\u2201\u2218\u2201\u2102\u2245\u2A6D\u222E\u{1D554}\u2210\xA9\u2117\u21B5\u2717\u{1D4B8}\u2ACF\u2AD1\u2AD0\u2AD2\u22EF\u2938\u2935\u22DE\u22DF\u21B6\u293D\u222A\u2A48\u2A46\u2A4A\u228D\u2A45\u222A\uFE00\u21B7\u293C\u22DE\u22DF\u22CE\u22CF\xA4\u21B6\u21B7\u22CE\u22CF\u2232\u2231\u232D\u21D3\u2965\u2020\u2138\u2193\u2010\u22A3\u290F\u02DD\u010F\u0434\u2146\u2021\u21CA\u2A77\xB0\u03B4\u29B1\u297F\u{1D521}\u21C3\u21C2\u22C4\u22C4\u2666\u2666\xA8\u03DD\u22F2\xF7\xF7\u22C7\u22C7\u0452\u231E\u230D$\u{1D555}\u02D9\u2250\u2251\u2238\u2214\u22A1\u2306\u2193\u21CA\u21C3\u21C2\u2910\u231F\u230C\u{1D4B9}\u0455\u29F6\u0111\u22F1\u25BF\u25BE\u21F5\u296F\u29A6\u045F\u27FF\u2A77\u2251\xE9\u2A6E\u011B\u2256\xEA\u2255\u044D\u0117\u2147\u2252\u{1D522}\u2A9A\xE8\u2A96\u2A98\u2A99\u23E7\u2113\u2A95\u2A97\u0113\u2205\u2205\u2205\u2003\u2004\u2005\u014B\u2002\u0119\u{1D556}\u22D5\u29E3\u2A71\u03B5\u03B5\u03F5\u2256\u2255\u2242\u2A96\u2A95=\u225F\u2261\u2A78\u29E5\u2253\u2971\u212F\u2250\u2242\u03B7\xF0\xEB\u20AC!\u2203\u2130\u2147\u2252\u0444\u2640\uFB03\uFB00\uFB04\u{1D523}\uFB01fj\u266D\uFB02\u25B1\u0192\u{1D557}\u2200\u22D4\u2AD9\u2A0D\xBD\u2153\xBC\u2155\u2159\u215B\u2154\u2156\xBE\u2157\u215C\u2158\u215A\u215D\u215E\u2044\u2322\u{1D4BB}\u2267\u2A8C\u01F5\u03B3\u03DD\u2A86\u011F\u011D\u0433\u0121\u2265\u22DB\u2265\u2267\u2A7E\u2A7E\u2AA9\u2A80\u2A82\u2A84\u22DB\uFE00\u2A94\u{1D524}\u226B\u22D9\u2137\u0453\u2277\u2A92\u2AA5\u2AA4\u2269\u2A8A\u2A8A\u2A88\u2A88\u2269\u22E7\u{1D558}`\u210A\u2273\u2A8E\u2A90>\u2AA7\u2A7A\u22D7\u2995\u2A7C\u2A86\u2978\u22D7\u22DB\u2A8C\u2277\u2273\u2269\uFE00\u2269\uFE00\u21D4\u200A\xBD\u210B\u044A\u2194\u2948\u21AD\u210F\u0125\u2665\u2665\u2026\u22B9\u{1D525}\u2925\u2926\u21FF\u223B\u21A9\u21AA\u{1D559}\u2015\u{1D4BD}\u210F\u0127\u2043\u2010\xED\u2063\xEE\u0438\u0435\xA1\u21D4\u{1D526}\xEC\u2148\u2A0C\u222D\u29DC\u2129\u0133\u012B\u2111\u2110\u2111\u0131\u22B7\u01B5\u2208\u2105\u221E\u29DD\u0131\u222B\u22BA\u2124\u22BA\u2A17\u2A3C\u0451\u012F\u{1D55A}\u03B9\u2A3C\xBF\u{1D4BE}\u2208\u22F9\u22F5\u22F4\u22F3\u2208\u2062\u0129\u0456\xEF\u0135\u0439\u{1D527}\u0237\u{1D55B}\u{1D4BF}\u0458\u0454\u03BA\u03F0\u0137\u043A\u{1D528}\u0138\u0445\u045C\u{1D55C}\u{1D4C0}\u21DA\u21D0\u291B\u290E\u2266\u2A8B\u2962\u013A\u29B4\u2112\u03BB\u27E8\u2991\u27E8\u2A85\xAB\u2190\u21E4\u291F\u291D\u21A9\u21AB\u2939\u2973\u21A2\u2AAB\u2919\u2AAD\u2AAD\uFE00\u290C\u2772{[\u298B\u298F\u298D\u013E\u013C\u2308{\u043B\u2936\u201C\u201E\u2967\u294B\u21B2\u2264\u2190\u21A2\u21BD\u21BC\u21C7\u2194\u21C6\u21CB\u21AD\u22CB\u22DA\u2264\u2266\u2A7D\u2A7D\u2AA8\u2A7F\u2A81\u2A83\u22DA\uFE00\u2A93\u2A85\u22D6\u22DA\u2A8B\u2276\u2272\u297C\u230A\u{1D529}\u2276\u2A91\u21BD\u21BC\u296A\u2584\u0459\u226A\u21C7\u231E\u296B\u25FA\u0140\u23B0\u23B0\u2268\u2A89\u2A89\u2A87\u2A87\u2268\u22E6\u27EC\u21FD\u27E6\u27F5\u27F7\u27FC\u27F6\u21AB\u21AC\u2985\u{1D55D}\u2A2D\u2A34\u2217_\u25CA\u25CA\u29EB(\u2993\u21C6\u231F\u21CB\u296D\u200E\u22BF\u2039\u{1D4C1}\u21B0\u2272\u2A8D\u2A8F[\u2018\u201A\u0142<\u2AA6\u2A79\u22D6\u22CB\u22C9\u2976\u2A7B\u2996\u25C3\u22B4\u25C2\u294A\u2966\u2268\uFE00\u2268\uFE00\u223A\xAF\u2642\u2720\u2720\u21A6\u21A6\u21A7\u21A4\u21A5\u25AE\u2A29\u043C\u2014\u2221\u{1D52A}\u2127\xB5\u2223*\u2AF0\xB7\u2212\u229F\u2238\u2A2A\u2ADB\u2026\u2213\u22A7\u{1D55E}\u2213\u{1D4C2}\u223E\u03BC\u22B8\u22B8\u22D9\u0338\u226B\u20D2\u226B\u0338\u21CD\u21CE\u22D8\u0338\u226A\u20D2\u226A\u0338\u21CF\u22AF\u22AE\u2207\u0144\u2220\u20D2\u2249\u2A70\u0338\u224B\u0338\u0149\u2249\u266E\u266E\u2115\xA0\u224E\u0338\u224F\u0338\u2A43\u0148\u0146\u2247\u2A6D\u0338\u2A42\u043D\u2013\u2260\u21D7\u2924\u2197\u2197\u2250\u0338\u2262\u2928\u2242\u0338\u2204\u2204\u{1D52B}\u2267\u0338\u2271\u2271\u2267\u0338\u2A7E\u0338\u2A7E\u0338\u2275\u226F\u226F\u21CE\u21AE\u2AF2\u220B\u22FC\u22FA\u220B\u045A\u21CD\u2266\u0338\u219A\u2025\u2270\u219A\u21AE\u2270\u2266\u0338\u2A7D\u0338\u2A7D\u0338\u226E\u2274\u226E\u22EA\u22EC\u2224\u{1D55F}\xAC\u2209\u22F9\u0338\u22F5\u0338\u2209\u22F7\u22F6\u220C\u220C\u22FE\u22FD\u2226\u2226\u2AFD\u20E5\u2202\u0338\u2A14\u2280\u22E0\u2AAF\u0338\u2280\u2AAF\u0338\u21CF\u219B\u2933\u0338\u219D\u0338\u219B\u22EB\u22ED\u2281\u22E1\u2AB0\u0338\u{1D4C3}\u2224\u2226\u2241\u2244\u2244\u2224\u2226\u22E2\u22E3\u2284\u2AC5\u0338\u2288\u2282\u20D2\u2288\u2AC5\u0338\u2281\u2AB0\u0338\u2285\u2AC6\u0338\u2289\u2283\u20D2\u2289\u2AC6\u0338\u2279\xF1\u2278\u22EA\u22EC\u22EB\u22ED\u03BD#\u2116\u2007\u22AD\u2904\u224D\u20D2\u22AC\u2265\u20D2>\u20D2\u29DE\u2902\u2264\u20D2<\u20D2\u22B4\u20D2\u2903\u22B5\u20D2\u223C\u20D2\u21D6\u2923\u2196\u2196\u2927\u24C8\xF3\u229B\u229A\xF4\u043E\u229D\u0151\u2A38\u2299\u29BC\u0153\u29BF\u{1D52C}\u02DB\xF2\u29C1\u29B5\u03A9\u222E\u21BA\u29BE\u29BB\u203E\u29C0\u014D\u03C9\u03BF\u29B6\u2296\u{1D560}\u29B7\u29B9\u2295\u2228\u21BB\u2A5D\u2134\u2134\xAA\xBA\u22B6\u2A56\u2A57\u2A5B\u2134\xF8\u2298\xF5\u2297\u2A36\xF6\u233D\u2225\xB6\u2225\u2AF3\u2AFD\u2202\u043F%.\u2030\u22A5\u2031\u{1D52D}\u03C6\u03D5\u2133\u260E\u03C0\u22D4\u03D6\u210F\u210E\u210F+\u2A23\u229E\u2A22\u2214\u2A25\u2A72\xB1\u2A26\u2A27\xB1\u2A15\u{1D561}\xA3\u227A\u2AB3\u2AB7\u227C\u2AAF\u227A\u2AB7\u227C\u2AAF\u2AB9\u2AB5\u22E8\u227E\u2032\u2119\u2AB5\u2AB9\u22E8\u220F\u232E\u2312\u2313\u221D\u221D\u227E\u22B0\u{1D4C5}\u03C8\u2008\u{1D52E}\u2A0C\u{1D562}\u2057\u{1D4C6}\u210D\u2A16?\u225F"\u21DB\u21D2\u291C\u290F\u2964\u223D\u0331\u0155\u221A\u29B3\u27E9\u2992\u29A5\u27E9\xBB\u2192\u2975\u21E5\u2920\u2933\u291E\u21AA\u21AC\u2945\u2974\u21A3\u219D\u291A\u2236\u211A\u290D\u2773}]\u298C\u298E\u2990\u0159\u0157\u2309}\u0440\u2937\u2969\u201D\u201D\u21B3\u211C\u211B\u211C\u211D\u25AD\xAE\u297D\u230B\u{1D52F}\u21C1\u21C0\u296C\u03C1\u03F1\u2192\u21A3\u21C1\u21C0\u21C4\u21CC\u21C9\u219D\u22CC\u02DA\u2253\u21C4\u21CC\u200F\u23B1\u23B1\u2AEE\u27ED\u21FE\u27E7\u2986\u{1D563}\u2A2E\u2A35)\u2994\u2A12\u21C9\u203A\u{1D4C7}\u21B1]\u2019\u2019\u22CC\u22CA\u25B9\u22B5\u25B8\u29CE\u2968\u211E\u015B\u201A\u227B\u2AB4\u2AB8\u0161\u227D\u2AB0\u015F\u015D\u2AB6\u2ABA\u22E9\u2A13\u227F\u0441\u22C5\u22A1\u2A66\u21D8\u2925\u2198\u2198\xA7;\u2929\u2216\u2216\u2736\u{1D530}\u2322\u266F\u0449\u0448\u2223\u2225\xAD\u03C3\u03C2\u03C2\u223C\u2A6A\u2243\u2243\u2A9E\u2AA0\u2A9D\u2A9F\u2246\u2A24\u2972\u2190\u2216\u2A33\u29E4\u2223\u2323\u2AAA\u2AAC\u2AAC\uFE00\u044C/\u29C4\u233F\u{1D564}\u2660\u2660\u2225\u2293\u2293\uFE00\u2294\u2294\uFE00\u228F\u2291\u228F\u2291\u2290\u2292\u2290\u2292\u25A1\u25A1\u25AA\u25AA\u2192\u{1D4C8}\u2216\u2323\u22C6\u2606\u2605\u03F5\u03D5\xAF\u2282\u2AC5\u2ABD\u2286\u2AC3\u2AC1\u2ACB\u228A\u2ABF\u2979\u2282\u2286\u2AC5\u228A\u2ACB\u2AC7\u2AD5\u2AD3\u227B\u2AB8\u227D\u2AB0\u2ABA\u2AB6\u22E9\u227F\u2211\u266A\u2283\xB9\xB2\xB3\u2AC6\u2ABE\u2AD8\u2287\u2AC4\u27C9\u2AD7\u297B\u2AC2\u2ACC\u228B\u2AC0\u2283\u2287\u2AC6\u228B\u2ACC\u2AC8\u2AD4\u2AD6\u21D9\u2926\u2199\u2199\u292A\xDF\u2316\u03C4\u23B4\u0165\u0163\u0442\u20DB\u2315\u{1D531}\u2234\u2234\u03B8\u03D1\u03D1\u2248\u223C\u2009\u2248\u223C\xFE\u02DC\xD7\u22A0\u2A31\u2A30\u222D\u2928\u22A4\u2336\u2AF1\u{1D565}\u2ADA\u2929\u2034\u2122\u25B5\u25BF\u25C3\u22B4\u225C\u25B9\u22B5\u25EC\u225C\u2A3A\u2A39\u29CD\u2A3B\u23E2\u{1D4C9}\u0446\u045B\u0167\u226C\u219E\u21A0\u21D1\u2963\xFA\u2191\u045E\u016D\xFB\u0443\u21C5\u0171\u296E\u297E\u{1D532}\xF9\u21BF\u21BE\u2580\u231C\u231C\u230F\u25F8\u016B\xA8\u0173\u{1D566}\u2191\u2195\u21BF\u21BE\u228E\u03C5\u03D2\u03C5\u21C8\u231D\u231D\u230E\u016F\u25F9\u{1D4CA}\u22F0\u0169\u25B5\u25B4\u21C8\xFC\u29A7\u21D5\u2AE8\u2AE9\u22A8\u299C\u03F5\u03F0\u2205\u03D5\u03D6\u221D\u2195\u03F1\u03C2\u228A\uFE00\u2ACB\uFE00\u228B\uFE00\u2ACC\uFE00\u03D1\u22B2\u22B3\u0432\u22A2\u2228\u22BB\u225A\u22EE||\u{1D533}\u22B2\u2282\u20D2\u2283\u20D2\u{1D567}\u221D\u22B3\u{1D4CB}\u2ACB\uFE00\u228A\uFE00\u2ACC\uFE00\u228B\uFE00\u299A\u0175\u2A5F\u2227\u2259\u2118\u{1D534}\u{1D568}\u2118\u2240\u2240\u{1D4CC}\u22C2\u25EF\u22C3\u25BD\u{1D535}\u27FA\u27F7\u03BE\u27F8\u27F5\u27FC\u22FB\u2A00\u{1D569}\u2A01\u2A02\u27F9\u27F6\u{1D4CD}\u2A06\u2A04\u25B3\u22C1\u22C0\xFD\u044F\u0177\u044B\xA5\u{1D536}\u0457\u{1D56A}\u{1D4CE}\u044E\xFF\u017A\u017E\u0437\u017C\u2128\u03B6\u{1D537}\u0436\u21DD\u{1D56B}\u{1D4CF}\u200D\u200C'];

// node_modules/domutils/node_modules/dom-serializer/node_modules/entities/dist/internal/decode-data-format.js
var META_BIAS = 35;
var HEADER_BIAS = 48;
var HEADER_LENGTH = 6;
var CHOICE_BITS_PER_CHAR = 6;
var BUCKET_HASH_1 = 2654435761;
var BUCKET_HASH_2 = 2246822507;
var PAIR_TABLE_SIZE = 1024;
var CHAR_REMAP = (() => {
  const remap = new Uint8Array(128);
  for (let code = 48; code <= 57; code++)
    remap[code] = code - 47;
  for (let code = 65; code <= 90; code++)
    remap[code] = code - 54;
  for (let code = 97; code <= 122; code++)
    remap[code] = code - 60;
  return remap;
})();
function exactKey(text2, nameStart, length) {
  return text2.charCodeAt(nameStart) << 25 | text2.charCodeAt(nameStart + 1) << 18 | text2.charCodeAt(nameStart + length - 2) << 11 | CHAR_REMAP[text2.charCodeAt(nameStart + length - 1)] << 5 | length;
}
function pairIndex(c0, c13) {
  return (c0 * 3 << 3 ^ c13) & PAIR_TABLE_SIZE - 1;
}
function bucketOne(key, buckets) {
  return (Math.imul(key, BUCKET_HASH_1) >>> 16) * buckets >>> 16;
}
function bucketTwo(key, buckets) {
  return (Math.imul(key, BUCKET_HASH_2) >>> 16) * buckets >>> 16;
}
function initDecodeData(packed) {
  const [data, values] = packed;
  const nameCount = data.charCodeAt(0) - HEADER_BIAS << 6 | data.charCodeAt(1) - HEADER_BIAS;
  const suffixesLength = data.charCodeAt(2) - HEADER_BIAS << 6 | data.charCodeAt(3) - HEADER_BIAS;
  const buckets = data.charCodeAt(4) - HEADER_BIAS << 6 | data.charCodeAt(5) - HEADER_BIAS;
  const metaStart = HEADER_LENGTH + suffixesLength;
  const choicesStart = metaStart + 2 * nameCount;
  const slotCount = 2 * buckets;
  const keys = new Int32Array(slotCount);
  const slotMidOff = new Uint16Array(slotCount);
  const slotValue = new Uint16Array(slotCount);
  const lengthBits = new Uint32Array(PAIR_TABLE_SIZE);
  const middleOffsets = /* @__PURE__ */ new Map();
  const middles = [];
  let name = "";
  let suffixOffset = HEADER_LENGTH;
  let valueOffset = 0;
  for (let index = 0; index < nameCount; index++) {
    const meta0 = data.charCodeAt(metaStart + 2 * index) - META_BIAS;
    const meta1 = data.charCodeAt(metaStart + 2 * index + 1) - META_BIAS;
    const prefixLength = meta0 & 31;
    const length = prefixLength + (meta1 & 31);
    const valueLength = (meta1 >> 5) + 1;
    name = name.slice(0, prefixLength) + data.slice(suffixOffset, suffixOffset + length - prefixLength);
    suffixOffset += length - prefixLength;
    const key = exactKey(name, 0, length);
    const choice = data.charCodeAt(choicesStart + Math.floor(index / CHOICE_BITS_PER_CHAR)) - HEADER_BIAS & 1 << index % CHOICE_BITS_PER_CHAR;
    let slot = 2 * (choice === 0 ? bucketOne : bucketTwo)(key, buckets);
    if (keys[slot] !== 0)
      slot += 1;
    keys[slot] = key;
    if (length > 4) {
      const middle = name.slice(2, length - 2);
      const existing = middleOffsets.get(middle);
      if (existing === void 0) {
        middleOffsets.set(middle, middles.length);
        slotMidOff[slot] = middles.length;
        for (let middleIndex = 0; middleIndex < middle.length; middleIndex += 2) {
          middles.push(middle.charCodeAt(middleIndex) | middle.charCodeAt(middleIndex + 1) << 16);
        }
      } else {
        slotMidOff[slot] = existing;
      }
    }
    const pair = pairIndex(name.charCodeAt(0), name.charCodeAt(1));
    lengthBits[pair] |= length <= 16 ? 1 << length - 2 : 32768;
    if ((meta0 & 32) !== 0) {
      lengthBits[pair] |= 1 << length - 2 + 16;
    }
    slotValue[slot] = valueOffset << 2 | valueLength - 1 | (meta0 & 32) >> 4;
    valueOffset += valueLength;
  }
  return {
    keys,
    buckets,
    slotMidOff,
    slotValue,
    values,
    lengthBits,
    middles: new Uint32Array(middles)
  };
}

// node_modules/domutils/node_modules/dom-serializer/node_modules/entities/dist/decode.js
var CHAR_AMP = 38;
var CHAR_NUM = 35;
var CHAR_SEMI = 59;
var CHAR_EQUALS = 61;
var CHAR_ZERO = 48;
var CHAR_LOWER_A = 97;
var CHAR_LOWER_X = 120;
var CHAR_UPPER_A = 65;
var TO_LOWER_BIT2 = 32;
function isNumber2(code) {
  return code - CHAR_ZERO >>> 0 <= 9;
}
function isAlphaNumeric(code) {
  return isNumber2(code) || (code | TO_LOWER_BIT2) - CHAR_LOWER_A >>> 0 <= 25;
}
function isEntityInAttributeInvalidEnd2(code) {
  return code === CHAR_EQUALS || isAlphaNumeric(code);
}
var DecodingMode2;
(function(DecodingMode3) {
  DecodingMode3[DecodingMode3["Legacy"] = 0] = "Legacy";
  DecodingMode3[DecodingMode3["Strict"] = 1] = "Strict";
  DecodingMode3[DecodingMode3["Attribute"] = 2] = "Attribute";
})(DecodingMode2 || (DecodingMode2 = {}));
var htmlDecode = /* @__PURE__ */ initDecodeData(htmlDecodeData);
var htmlKeys = /* @__PURE__ */ (() => htmlDecode.keys)();
var htmlBuckets = /* @__PURE__ */ (() => htmlDecode.buckets)();
var htmlSlotMidOff = /* @__PURE__ */ (() => htmlDecode.slotMidOff)();
var htmlLengthBits = /* @__PURE__ */ (() => htmlDecode.lengthBits)();
var htmlMiddles = /* @__PURE__ */ (() => htmlDecode.middles)();
var htmlSlotValue = /* @__PURE__ */ (() => htmlDecode.slotValue)();
var htmlValues = /* @__PURE__ */ (() => htmlDecode.values)();
function emitHtmlValue(packed) {
  const off = packed >> 2;
  return (packed & 1) === 0 ? htmlValues.charAt(off) : htmlValues.slice(off, off + (packed & 1) + 1);
}
function findSlotHtml(text2, start, length) {
  const c0 = text2.charCodeAt(start);
  const c13 = text2.charCodeAt(start + 1);
  const c2 = text2.charCodeAt(start + length - 2);
  const c3 = text2.charCodeAt(start + length - 1);
  if ((c0 | c13 | c2 | c3) > 127)
    return -1;
  const key = c0 << 25 | c13 << 18 | c2 << 11 | CHAR_REMAP[c3] << 5 | length;
  let slot = 2 * ((Math.imul(key, BUCKET_HASH_1) >>> 16) * htmlBuckets >>> 16);
  for (let attempt2 = 0; ; attempt2++) {
    if (htmlKeys[slot] === key && (length <= 4 || isMidMatchHtml(slot, text2, start, length))) {
      return slot;
    }
    if (htmlKeys[slot + 1] === key && (length <= 4 || isMidMatchHtml(slot + 1, text2, start, length))) {
      return slot + 1;
    }
    if (attempt2 === 1)
      return -1;
    slot = 2 * ((Math.imul(key, BUCKET_HASH_2) >>> 16) * htmlBuckets >>> 16);
  }
}
function isMidMatchHtml(slot, text2, start, length) {
  let wordIndex = htmlSlotMidOff[slot];
  let index = start + 2;
  const end = start + length - 2;
  while (index + 1 < end) {
    if ((text2.charCodeAt(index) | text2.charCodeAt(index + 1) << 16) !== htmlMiddles[wordIndex++])
      return false;
    index += 2;
  }
  return index === end || text2.charCodeAt(index) === (htmlMiddles[wordIndex] & 65535);
}
var NUMERIC_CONSUMED_SHIFT = 21;
var NUMERIC_CODE_POINT_MASK = 2097151;
var NUMERIC_CONSUMED_OVERFLOW = 2047;
var longNumericConsumed = 0;
function unpackConsumed(packed) {
  const consumed = packed >>> NUMERIC_CONSUMED_SHIFT;
  return consumed === NUMERIC_CONSUMED_OVERFLOW ? longNumericConsumed : consumed;
}
var numericDigits = /* @__PURE__ */ (() => {
  const digits2 = new Uint8Array(128).fill(255);
  for (let digit = 0; digit < 10; digit++) {
    digits2[CHAR_ZERO + digit] = digit;
  }
  for (let digit = 0; digit < 6; digit++) {
    digits2[CHAR_UPPER_A + digit] = digit + 10;
    digits2[CHAR_LOWER_A + digit] = digit + 10;
  }
  return digits2;
})();
function parseNumericEntity(input, offset, isStrict) {
  const inputLength = input.length;
  let index = offset;
  let codePoint = 0;
  let digitsStart;
  if ((input.charCodeAt(index) | TO_LOWER_BIT2) === CHAR_LOWER_X) {
    index += 1;
    digitsStart = index;
    while (index < inputLength) {
      const char = input.charCodeAt(index);
      if (char >= 128)
        break;
      const digit = numericDigits[char];
      if (digit <= 15) {
        codePoint = codePoint * 16 + digit;
        index++;
      } else {
        break;
      }
    }
  } else {
    digitsStart = index;
    while (index < inputLength) {
      const char = input.charCodeAt(index);
      if (char >= 128)
        break;
      const digit = numericDigits[char];
      if (digit <= 9) {
        codePoint = codePoint * 10 + digit;
        index++;
      } else {
        break;
      }
    }
  }
  if (index === digitsStart)
    return 0;
  if (codePoint > 1114111)
    codePoint = 1114112;
  let consumed = index - offset + 2;
  if (index < inputLength && input.charCodeAt(index) === CHAR_SEMI) {
    consumed += 1;
  } else if (isStrict) {
    return 0;
  }
  if (consumed >= NUMERIC_CONSUMED_OVERFLOW) {
    longNumericConsumed = consumed;
    consumed = NUMERIC_CONSUMED_OVERFLOW;
  }
  return consumed << NUMERIC_CONSUMED_SHIFT | codePoint;
}
function findLegacySlot(input, start, maxLength) {
  let legacy = htmlLengthBits[pairIndex(input.charCodeAt(start), input.charCodeAt(start + 1))] >>> 16 & 31;
  while (legacy !== 0) {
    const top = 31 - Math.clz32(legacy);
    legacy ^= 1 << top;
    if (top + 2 > maxLength)
      continue;
    const slot = findSlotHtml(input, start, top + 2);
    if (slot >= 0 && (htmlSlotValue[slot] & 2) !== 0) {
      return slot << 3 | top + 2;
    }
  }
  return -1;
}
function findLongClassMatch(input, start, mode) {
  const length = input.slice(start, start + 32).indexOf(";");
  if (length - 2 >>> 0 <= 29) {
    const slot = findSlotHtml(input, start, length);
    if (slot >= 0)
      return slot << 6 | length + 1;
  }
  if (mode !== DecodingMode2.Strict) {
    const packed = findLegacySlot(input, start, Math.min(31, input.length - start));
    if (packed >= 0) {
      const length2 = packed & 7;
      if (mode !== DecodingMode2.Attribute || start + length2 >= input.length || !isEntityInAttributeInvalidEnd2(input.charCodeAt(start + length2)))
        return packed >> 3 << 6 | length2;
    }
  }
  return -1;
}
function nextOffset(input, last2) {
  if (last2 >= input.length)
    return -1;
  return input.charCodeAt(last2) === CHAR_AMP ? last2 : input.indexOf("&", last2);
}
function decodeHtmlText(input, mode) {
  const isLegacyAllowed = mode !== DecodingMode2.Strict;
  let offset = input.indexOf("&");
  if (offset < 0)
    return input;
  const inputLength = input.length;
  let result = "";
  let last2 = 0;
  do {
    const start = offset + 1;
    if (start + 1 >= inputLength)
      break;
    const c0 = input.charCodeAt(start);
    if (c0 === CHAR_AMP) {
      offset = start;
      continue;
    }
    if (c0 === CHAR_NUM) {
      const packed = parseNumericEntity(input, start + 1, !isLegacyAllowed);
      const consumed = unpackConsumed(packed);
      if (consumed === 0) {
        offset = input.indexOf("&", start);
      } else {
        if (last2 !== offset) {
          result += input.slice(last2, offset);
        }
        result += codePointToString2(packed & NUMERIC_CODE_POINT_MASK);
        last2 = offset + consumed;
        offset = nextOffset(input, last2);
      }
      continue;
    }
    const bits = htmlLengthBits[pairIndex(c0, input.charCodeAt(start + 1))];
    if ((bits & 32768) !== 0) {
      const packed = findLongClassMatch(input, start, mode);
      if (packed >= 0) {
        if (last2 !== offset)
          result += input.slice(last2, offset);
        result += emitHtmlValue(htmlSlotValue[packed >> 6]);
        last2 = start + (packed & 63);
        offset = nextOffset(input, last2);
      } else {
        offset = input.indexOf("&", start);
      }
      continue;
    }
    let probed = bits & 32767;
    let matched = -1;
    while (probed !== 0) {
      const low = probed & -probed;
      probed ^= low;
      const length = 33 - Math.clz32(low);
      const end = start + length;
      if (end > inputLength)
        break;
      const isTerminated = end < inputLength && input.charCodeAt(end) === CHAR_SEMI;
      if (!(isTerminated || isLegacyAllowed && (bits >>> length + 14 & 1) !== 0))
        continue;
      const slot = findSlotHtml(input, start, length);
      if (slot < 0)
        continue;
      if (isTerminated) {
        matched = slot << 6 | 32 | length + 1;
        break;
      }
      if ((htmlSlotValue[slot] & 2) !== 0) {
        matched = slot << 6 | length;
      }
    }
    if (matched >= 0) {
      const length = matched & 31;
      if ((matched & 32) !== 0 || mode !== DecodingMode2.Attribute || start + length >= inputLength || !isEntityInAttributeInvalidEnd2(input.charCodeAt(start + length))) {
        if (last2 !== offset)
          result += input.slice(last2, offset);
        result += emitHtmlValue(htmlSlotValue[matched >> 6]);
        last2 = start + length;
        offset = nextOffset(input, last2);
        continue;
      }
    }
    offset = input.indexOf("&", start + 1);
  } while (offset >= 0);
  return result + input.slice(last2);
}
function decodeHTMLAttribute(htmlAttribute) {
  return decodeHtmlText(htmlAttribute, DecodingMode2.Attribute);
}

// node_modules/domutils/node_modules/dom-serializer/node_modules/entities/dist/escape.js
function getEscape(char) {
  return char === 34 ? "&quot;" : char === 38 ? "&amp;" : char === 39 ? "&apos;" : char === 60 ? "&lt;" : char === 62 ? "&gt;" : "&nbsp;";
}
var XML_BITSET_VALUE = 1342177476;
var xmlEncodeRegex = /["&'<>\u0080-\uFFFF]/g;
function isXmlEscapable(code) {
  return code >= 128 || code >= 32 && code < 64 && (XML_BITSET_VALUE >>> code & 1) === 1;
}
function encodeXML(input) {
  const { length } = input;
  let out;
  let last2 = 0;
  let index = 0;
  while (index < length) {
    const char = input.charCodeAt(index);
    if (!isXmlEscapable(char)) {
      const bound = Math.min(index + 32, length);
      let next = index + 1;
      while (next < bound && !isXmlEscapable(input.charCodeAt(next))) {
        next++;
      }
      if (next < bound) {
        index = next;
        continue;
      }
      if (next >= length)
        break;
      xmlEncodeRegex.lastIndex = next;
      if (!xmlEncodeRegex.test(input))
        break;
      index = xmlEncodeRegex.lastIndex - 1;
      continue;
    }
    if (out === void 0)
      out = input.substring(0, index);
    else if (last2 !== index)
      out += input.substring(last2, index);
    if (char < 64) {
      out += getEscape(char);
      last2 = index += 1;
      continue;
    }
    const cp = input.codePointAt(index);
    out += `&#${cp};`;
    if (cp !== char)
      index++;
    last2 = index += 1;
  }
  if (out === void 0)
    return input;
  if (last2 < length)
    out += input.substr(last2);
  return out;
}
function escapeWithRegex(re, data) {
  re.lastIndex = 0;
  if (!re.test(data))
    return data;
  let out = "";
  let last2 = 0;
  do {
    const index = re.lastIndex - 1;
    if (last2 !== index)
      out += data.substring(last2, index);
    const char = data.charCodeAt(index);
    out += getEscape(char);
    last2 = index + 1;
  } while (re.test(data));
  return out + data.substring(last2);
}
var attributeEscapeRegex = /["&<>\u{A0}]/gu;
function escapeAttribute(data) {
  return escapeWithRegex(attributeEscapeRegex, data);
}
var textEscapeRegex = /[&<>\u{A0}]/gu;
function escapeText(data) {
  return escapeWithRegex(textEscapeRegex, data);
}

// node_modules/domutils/node_modules/dom-serializer/node_modules/entities/dist/index.js
var EntityLevel;
(function(EntityLevel3) {
  EntityLevel3[EntityLevel3["XML"] = 0] = "XML";
  EntityLevel3[EntityLevel3["HTML"] = 1] = "HTML";
})(EntityLevel || (EntityLevel = {}));
var EncodingMode;
(function(EncodingMode3) {
  EncodingMode3[EncodingMode3["UTF8"] = 0] = "UTF8";
  EncodingMode3[EncodingMode3["ASCII"] = 1] = "ASCII";
  EncodingMode3[EncodingMode3["Extensive"] = 2] = "Extensive";
  EncodingMode3[EncodingMode3["Attribute"] = 3] = "Attribute";
  EncodingMode3[EncodingMode3["Text"] = 4] = "Text";
})(EncodingMode || (EncodingMode = {}));

// node_modules/domutils/node_modules/dom-serializer/dist/foreign-names.js
var elementNames = new Map("altGlyph altGlyphDef altGlyphItem animateColor animateMotion animateTransform clipPath feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence foreignObject glyphRef linearGradient radialGradient textPath".split(" ").map((name) => [name.toLowerCase(), name]));
var attributeNames = new Map("definitionURL attributeName attributeType baseFrequency baseProfile calcMode clipPathUnits diffuseConstant edgeMode filterUnits glyphRef gradientTransform gradientUnits kernelMatrix kernelUnitLength keyPoints keySplines keyTimes lengthAdjust limitingConeAngle markerHeight markerUnits markerWidth maskContentUnits maskUnits numOctaves pathLength patternContentUnits patternTransform patternUnits pointsAtX pointsAtY pointsAtZ preserveAlpha preserveAspectRatio primitiveUnits refX refY repeatCount repeatDur requiredExtensions requiredFeatures specularConstant specularExponent spreadMethod startOffset stdDeviation stitchTiles surfaceScale systemLanguage tableValues targetX targetY textLength viewBox viewTarget xChannelSelector yChannelSelector zoomAndPan".split(" ").map((name) => [name.toLowerCase(), name]));

// node_modules/domutils/node_modules/dom-serializer/dist/index.js
var unencodedElements = new Set("style script xmp iframe noembed noframes plaintext".split(" "));
var voidElements2 = new Set("area base basefont br col command embed frame hr img input isindex keygen link meta param source track wbr".split(" "));
var foreignElements = /* @__PURE__ */ new Set(["svg", "math"]);
var foreignModeIntegrationPoints = new Set("mi mo mn ms mtext annotation-xml foreignObject desc title".split(" "));
var mathIntegrationPoints = /* @__PURE__ */ new Set(["mi", "mo", "mn", "ms", "mtext"]);
var reHtmlEncoding = /^(?:text\/html|application\/xhtml\+xml)$/i;
function render(node, options = {}) {
  let nodes = "length" in node ? node : [node];
  const first = nodes.length === 1 ? nodes[0] : void 0;
  if (first?.type === Root) {
    nodes = first.children;
  }
  if (nodes.length === 0)
    return "";
  const xmlMode = options.xmlMode ?? false;
  return renderChildren(nodes, options, xmlMode);
}
var dist_default = render;
function renderChildren(nodes, options, mode) {
  let output = "";
  let index = 0;
  let close = "";
  let stack;
  let htmlAnnotations;
  while (true) {
    siblings: while (index < nodes.length) {
      const node = nodes[index++];
      switch (node.type) {
        case Tag:
        case Script:
        case Style: {
          const element = node;
          let xmlMode = mode;
          if (typeof xmlMode === "string") {
            if (xmlMode === "foreign") {
              element.name = elementNames.get(element.name) ?? element.name;
            }
            const parent = element.parent;
            if (parent) {
              if (options.xmlMode === "foreign") {
                if (foreignModeIntegrationPoints.has(parent.name)) {
                  xmlMode = false;
                }
              } else if (xmlMode === "foreign") {
                switch (parent.name) {
                  case "foreignObject":
                  case "desc":
                  case "title": {
                    xmlMode = false;
                  }
                }
              } else if (mathIntegrationPoints.has(parent.name) && // `mglyph` and `malignmark` stay MathML there
              element.name !== "mglyph" && element.name !== "malignmark") {
                xmlMode = false;
              } else if (parent.name === "annotation-xml") {
                if (element.name === "svg") {
                  xmlMode = "foreign";
                } else {
                  let isHtml = htmlAnnotations?.get(parent);
                  if (isHtml === void 0) {
                    isHtml = hasHtmlEncoding(parent.attribs, options);
                    if (parent.children.length > 1) {
                      htmlAnnotations ??= /* @__PURE__ */ new Map();
                      htmlAnnotations.set(parent, isHtml);
                    }
                  }
                  if (isHtml)
                    xmlMode = false;
                }
              }
            }
          }
          if (!xmlMode && foreignElements.has(element.name)) {
            xmlMode = element.name === "math" && options.xmlMode !== "foreign" ? "math" : "foreign";
          }
          const { name, children } = element;
          const isVoid = !xmlMode && voidElements2.has(name);
          let tag = `<${name}${formatAttributes(element.attribs, options, xmlMode)}`;
          if (children.length === 0 && (xmlMode ? options.selfClosingTags !== false || // `</br>` would be parsed as another `<br>`, also in foreign content
          xmlMode !== true && name === "br" : options.selfClosingTags && isVoid)) {
            tag += xmlMode ? "/>" : " />";
          } else {
            tag += ">";
            if (children.length === 1 && children[0].type === Text) {
              tag += renderText(children[0], options, xmlMode);
              if (!isVoid)
                tag += `</${name}>`;
            } else if (children.length > 0) {
              const end = isVoid ? "" : `</${name}>`;
              if (index < nodes.length) {
                stack = { nodes, index, mode, close, parent: stack };
                close = end;
              } else {
                close = end + close;
              }
              nodes = children;
              index = 0;
              mode = xmlMode;
            } else if (!isVoid) {
              tag += `</${name}>`;
            }
          }
          output += tag;
          continue siblings;
        }
        case Root: {
          if (index < nodes.length) {
            stack = { nodes, index, mode, close, parent: stack };
            close = "";
          }
          nodes = node.children;
          index = 0;
          continue siblings;
        }
        default: {
          output += renderNode(node, options, mode);
        }
      }
    }
    output += close;
    if (!stack)
      return output;
    ({ nodes, index, mode, close, parent: stack } = stack);
  }
}
function renderNode(node, options, xmlMode) {
  switch (node.type) {
    case Directive: {
      return `<${node.data}>`;
    }
    case Comment: {
      return `<!--${node.data}-->`;
    }
    case CDATA: {
      return `<![CDATA[${node.children[0].data}]]>`;
    }
    case Text: {
      return renderText(node, options, xmlMode);
    }
  }
}
function renderText(element, options, xmlMode) {
  const data = element.data || "";
  if ((options.encodeEntities ?? options.decodeEntities) !== false && !(!xmlMode && element.parent && unencodedElements.has(element.parent.name))) {
    return (xmlMode || options.encodeEntities !== "utf8" ? encodeXML : escapeText)(data);
  }
  return data;
}
function replaceQuotes(value) {
  return value.replaceAll('"', "&quot;");
}
function hasHtmlEncoding(attributes, options) {
  for (const key in attributes) {
    if (!Object.hasOwn(attributes, key) || key.toLowerCase() !== "encoding") {
      continue;
    }
    let value = String(attributes[key]);
    if ((options.encodeEntities ?? options.decodeEntities) === false) {
      value = decodeHTMLAttribute(value);
    }
    return value === "text/html" || value === "application/xhtml+xml" || reHtmlEncoding.test(value);
  }
  return false;
}
function formatAttributes(attributes, options, xmlMode) {
  if (!attributes)
    return "";
  const encode = (options.encodeEntities ?? options.decodeEntities) === false ? replaceQuotes : xmlMode || options.encodeEntities !== "utf8" ? encodeXML : escapeAttribute;
  const isForeign = typeof xmlMode === "string";
  const isShowEmpty = !!(options.emptyAttrs ?? xmlMode);
  let result = "";
  for (const key in attributes) {
    if (!Object.hasOwn(attributes, key))
      continue;
    const value = attributes[key];
    const k4 = isForeign ? attributeNames.get(key) ?? key : key;
    result += !isShowEmpty && (value == null || value === "") ? ` ${k4}` : ` ${k4}="${encode(value == null ? "" : String(value))}"`;
  }
  return result;
}

// node_modules/domutils/dist/stringify.js
function getOuterHTML(node, options) {
  return dist_default(node, options);
}
function getInnerHTML(node, options) {
  return hasChildren(node) ? node.children.map((node2) => getOuterHTML(node2, options)).join("") : "";
}
function getText(node) {
  return collectText(node, "getText");
}
function textContent(node) {
  return collectText(node, "textContent");
}
function innerText(node) {
  if (Array.isArray(node))
    return node.map(innerText).join("");
  return collectText(node.type === ElementType.Root ? node.children : node, "innerText");
}
function collectText(node, rule) {
  let nodes = Array.isArray(node) ? node : readNode(node, rule);
  if (typeof nodes === "string")
    return nodes;
  let end = nodes.length;
  if (end === 0)
    return "";
  let text2 = "";
  let parts = end > 1024 ? [] : void 0;
  const parents = [];
  const indices = [];
  const ends = [];
  let depth = 0;
  let index = 0;
  while (true) {
    if (index >= end) {
      if (depth === 0)
        return parts ? parts.join("") : text2;
      nodes = parents[--depth];
      index = indices[depth];
      end = ends[depth];
      continue;
    }
    const current = nodes[index++];
    if (current === void 0)
      continue;
    const result = readNode(current, rule);
    if (typeof result === "string") {
      if (parts) {
        if (result.length > 0)
          parts.push(result);
      } else
        text2 += result;
    } else if (result.length > 0) {
      if (index < end) {
        parents[depth] = nodes;
        indices[depth] = index;
        ends[depth++] = end;
      }
      nodes = result;
      end = nodes.length;
      index = 0;
      if (!parts && end > 1024)
        parts = [text2];
    }
  }
}
function readNode(node, rule) {
  if (isText(node))
    return node.data;
  if (rule === "getText") {
    if (isTag2(node))
      return node.name === "br" ? "\n" : node.children;
    return isCDATA(node) ? node.children : "";
  }
  if (rule === "textContent") {
    return !isComment(node) && hasChildren(node) ? node.children : "";
  }
  return (node.type === ElementType.Tag || isCDATA(node)) && hasChildren(node) ? node.children : "";
}

// node_modules/domutils/dist/feeds.js
function getFeed(document2) {
  const feedRoot = getOneElement(isValidFeed, document2);
  if (!feedRoot)
    return null;
  const isAtom = feedRoot.name === "feed";
  const itemName = isAtom ? "entry" : "item";
  const items = [];
  const lists = [feedRoot.children];
  const indices = [0];
  while (lists.length > 0) {
    const top = lists.length - 1;
    if (indices[top] >= lists[top].length) {
      lists.pop();
      indices.pop();
      continue;
    }
    const node = lists[top][indices[top]++];
    if (isTag2(node) && node.name === itemName) {
      items.push(node);
    } else if (hasChildren(node)) {
      lists.push(node.children);
      indices.push(0);
    }
  }
  if (isAtom)
    return getAtomFeed(feedRoot, items);
  return getRssFeed(feedRoot, items);
}
function getAtomFeed(feedRoot, items) {
  const childs = feedRoot.children;
  const feed = {
    type: "atom",
    items: items.map((item) => {
      const { children } = item;
      const entry = { media: getMediaElements(children) };
      addConditionally(entry, "id", "id", children);
      addConditionally(entry, "title", "title", children);
      const href2 = getAtomLink(children);
      if (href2) {
        entry.link = href2;
      }
      const description = fetch("summary", children) || fetch("content", children);
      if (description) {
        entry.description = description;
      }
      const pubDate = fetch("published", children) || fetch("updated", children);
      if (pubDate) {
        entry.pubDate = new Date(pubDate);
      }
      return entry;
    })
  };
  addConditionally(feed, "id", "id", childs);
  addConditionally(feed, "title", "title", childs);
  const href = getAtomLink(childs);
  if (href) {
    feed.link = href;
  }
  addConditionally(feed, "description", "subtitle", childs);
  const updated = fetch("updated", childs);
  if (updated) {
    feed.updated = new Date(updated);
  }
  const author = getAtomFeedAuthorEmail(childs);
  if (author) {
    feed.author = author;
  }
  return feed;
}
function getAtomFeedAuthorEmail(nodes) {
  for (const node of nodes) {
    if (!isTag2(node) || node.name !== "author")
      continue;
    const email = getAuthorEmail(node);
    if (email)
      return email;
  }
  const stack = [];
  let children = nodes;
  let index = 0;
  while (true) {
    if (index === children.length) {
      const frame = stack.pop();
      if (!frame)
        return void 0;
      ({ children, index } = frame);
      continue;
    }
    const node = children[index++];
    if (isTag2(node)) {
      const { name } = node;
      if (name === "entry" || name === "feed")
        continue;
      if (name === "author") {
        if (children !== nodes) {
          const email = getAuthorEmail(node);
          if (email)
            return email;
        }
        continue;
      }
    } else if (!hasChildren(node)) {
      continue;
    }
    const descendants = node.children;
    if (descendants.length === 0)
      continue;
    if (index < children.length)
      stack.push({ children, index });
    children = descendants;
    index = 0;
  }
}
function getAuthorEmail(author) {
  const stack = [author];
  let isInEmail = false;
  let text2 = "";
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (isInEmail) {
      if (isText(node))
        text2 += node.data;
    } else if (isTag2(node) && node.name === "email") {
      isInEmail = true;
      stack.length = 0;
    }
    if (!hasChildren(node))
      continue;
    const { children } = node;
    for (let index = children.length - 1; index >= 0; index--) {
      const child = children[index];
      if (!isTag2(child) || child.name !== "author")
        stack.push(child);
    }
  }
  return trimCopy(text2);
}
function getRssFeed(feedRoot, items) {
  const childs = getOneElement("channel", feedRoot.children)?.children ?? [];
  const feed = {
    type: feedRoot.name.substr(0, 3),
    id: "",
    items: items.map((item) => {
      const { children } = item;
      const entry = { media: getMediaElements(children) };
      addConditionally(entry, "id", "guid", children);
      addConditionally(entry, "title", "title", children);
      addConditionally(entry, "link", "link", children);
      addConditionally(entry, "description", "description", children);
      const pubDate = fetch("pubDate", children) || fetch("dc:date", children);
      if (pubDate)
        entry.pubDate = new Date(pubDate);
      return entry;
    })
  };
  addConditionally(feed, "title", "title", childs);
  addConditionally(feed, "link", "link", childs);
  addConditionally(feed, "description", "description", childs);
  const updated = fetch("lastBuildDate", childs);
  if (updated) {
    feed.updated = new Date(updated);
  }
  addConditionally(feed, "author", "managingEditor", childs, true);
  return feed;
}
var MEDIA_KEYS_STRING = ["url", "type", "lang"];
var MEDIA_NUMBERS = [
  ["fileSize", Number.parseInt],
  ["bitrate", Number.parseFloat],
  ["framerate", Number.parseFloat],
  ["samplingrate", Number.parseFloat],
  ["channels", Number.parseInt],
  ["duration", Number.parseFloat],
  ["height", Number.parseInt],
  ["width", Number.parseInt]
];
function getMediaElements(where) {
  return getElementsByTagName("media:content", where).map((element) => {
    const { attribs } = element;
    const media = {
      medium: attribs["medium"],
      isDefault: !!attribs["isDefault"]
    };
    for (const attrib of MEDIA_KEYS_STRING) {
      const value = attribs[attrib];
      if (value)
        media[attrib] = value;
    }
    for (const [attrib, parse5] of MEDIA_NUMBERS) {
      const value = attribs[attrib];
      if (value)
        media[attrib] = parse5(value, 10);
    }
    if (attribs["expression"]) {
      media.expression = attribs["expression"];
    }
    return media;
  });
}
function getOneElement(tagName, node) {
  return getElementsByTagName(tagName, node, true, 1)[0];
}
var ATOM_ALTERNATE = "http://www.iana.org/assignments/relation/alternate";
function getAtomLink(nodes) {
  let first;
  for (const node of nodes) {
    if (!isTag2(node) || node.name !== "link")
      continue;
    const { rel: relation } = node.attribs;
    if (!relation || relation === "alternate" || relation === ATOM_ALTERNATE) {
      return node.attribs["href"];
    }
    first ??= node;
  }
  return first?.attribs["href"];
}
function fetch(tagName, where, shouldRecurse = false) {
  return trimCopy(textContent(getElementsByTagName(tagName, where, shouldRecurse, 1)));
}
function trimCopy(text2) {
  const trimmed = text2.trim();
  return trimmed.length === text2.length ? trimmed : ` ${trimmed}`.slice(1);
}
function addConditionally(object, property, tagName, where, shouldRecurse = false) {
  const value = fetch(tagName, where, shouldRecurse);
  if (value)
    object[property] = value;
}
function isValidFeed(value) {
  return ["rss", "feed", "rdf:RDF"].includes(value);
}

// node_modules/domutils/dist/helpers.js
function removeSubsets(nodes) {
  if (nodes.length < 2)
    return nodes;
  const members = new Set(nodes);
  const known = /* @__PURE__ */ new Map();
  let kept = 0;
  for (const node of members) {
    let ancestor = node.parent;
    while (ancestor && !members.has(ancestor) && !known.has(ancestor)) {
      ancestor = ancestor.parent;
    }
    const isContained = ancestor !== null && (members.has(ancestor) || known.get(ancestor) === true);
    for (let walked = node.parent; walked && walked !== ancestor; walked = walked.parent) {
      known.set(walked, isContained);
    }
    if (!isContained) {
      if (nodes[kept] !== node)
        nodes[kept] = node;
      kept++;
    }
  }
  if (kept !== nodes.length)
    nodes.length = kept;
  return nodes;
}
var DocumentPosition;
(function(DocumentPosition2) {
  DocumentPosition2[DocumentPosition2["DISCONNECTED"] = 1] = "DISCONNECTED";
  DocumentPosition2[DocumentPosition2["PRECEDING"] = 2] = "PRECEDING";
  DocumentPosition2[DocumentPosition2["FOLLOWING"] = 4] = "FOLLOWING";
  DocumentPosition2[DocumentPosition2["CONTAINS"] = 8] = "CONTAINS";
  DocumentPosition2[DocumentPosition2["CONTAINED_BY"] = 16] = "CONTAINED_BY";
})(DocumentPosition || (DocumentPosition = {}));
function compareDocumentPosition(nodeA, nodeB) {
  if (nodeA === nodeB) {
    return 0;
  }
  const aParents = [];
  const bParents = [];
  let current = hasChildren(nodeA) ? nodeA : nodeA.parent;
  while (current) {
    aParents.push(current);
    current = current.parent;
  }
  current = hasChildren(nodeB) ? nodeB : nodeB.parent;
  while (current) {
    bParents.push(current);
    current = current.parent;
  }
  let a = aParents.length - 1;
  let b = bParents.length - 1;
  while (a >= 0 && b >= 0 && aParents[a] === bParents[b]) {
    a--;
    b--;
  }
  if (a === aParents.length - 1) {
    return DocumentPosition.DISCONNECTED;
  }
  const sharedParent = aParents[a + 1];
  const siblings = sharedParent.children;
  const aSibling = a >= 0 ? aParents[a] : nodeA;
  const bSibling = b >= 0 ? bParents[b] : nodeB;
  if (siblings.indexOf(aSibling) > siblings.indexOf(bSibling)) {
    if (sharedParent === nodeB) {
      return DocumentPosition.FOLLOWING | DocumentPosition.CONTAINED_BY;
    }
    return DocumentPosition.FOLLOWING;
  }
  if (sharedParent === nodeA) {
    return DocumentPosition.PRECEDING | DocumentPosition.CONTAINS;
  }
  return DocumentPosition.PRECEDING;
}
function uniqueSort(nodes) {
  const lastIndex = /* @__PURE__ */ new Map();
  for (let index = 0; index < nodes.length; index++) {
    if (index in nodes)
      lastIndex.set(nodes[index], index);
  }
  nodes = nodes.filter((node, index) => lastIndex.get(node) === index);
  if (nodes.length >= 32) {
    const roots = [];
    climb: for (const node of nodes) {
      let child = node;
      while (true) {
        const { parent } = child;
        if (parent === null) {
          roots.push(child);
          continue climb;
        }
        const known = lastIndex.get(parent);
        if (known !== void 0) {
          if (typeof known === "number") {
            lastIndex.set(parent, known < 0 ? known - 1 : parent);
          } else if (known !== parent)
            lastIndex.set(parent, -2);
          continue climb;
        }
        lastIndex.set(parent, child);
        child = parent;
      }
    }
    const sorted = [];
    const rootOf = /* @__PURE__ */ new Map();
    const stack = [];
    const links = [];
    walk: for (const root of roots) {
      let node = root;
      let next = lastIndex.get(root);
      while (true) {
        while (typeof next === "object" && next !== null && next !== node) {
          node = next;
          next = lastIndex.get(node);
        }
        if (next === void 0 || next === null)
          break walk;
        let count = Number.POSITIVE_INFINITY;
        if (typeof next === "number" && next < 0) {
          count = -next;
        } else {
          if (roots.length > 1) {
            rootOf.set(node, root);
            lastIndex.set(node, sorted.length);
          }
          sorted.push(node);
          if (next !== node)
            count = 0;
        }
        if (count > 0 && hasChildren(node)) {
          const { children } = node;
          const start = stack.length;
          for (let index = 0; count > 0 && index < children.length; index++) {
            const child = children[index];
            const link = lastIndex.get(child);
            if (link !== void 0) {
              if (link === null || child.parent !== node) {
                break walk;
              }
              lastIndex.set(child, null);
              stack.push(child);
              links.push(link);
              count--;
            }
          }
          for (let a = start, b = stack.length - 1; a < b; a++, b--) {
            const child = stack[a];
            stack[a] = stack[b];
            stack[b] = child;
            const link = links[a];
            links[a] = links[b];
            links[b] = link;
          }
        }
        const found = stack.pop();
        if (found === void 0)
          continue walk;
        node = found;
        next = links.pop();
      }
    }
    if (sorted.length === nodes.length) {
      if (roots.length === 1)
        return sorted;
      nodes.sort((a, b) => rootOf.get(a) === rootOf.get(b) ? lastIndex.get(a) - lastIndex.get(b) : 0);
      return nodes;
    }
  }
  nodes.sort((a, b) => {
    const relative4 = compareDocumentPosition(a, b);
    if (relative4 & DocumentPosition.PRECEDING) {
      return -1;
    }
    if (relative4 & DocumentPosition.FOLLOWING) {
      return 1;
    }
    return 0;
  });
  return nodes;
}

// node_modules/domutils/dist/manipulation.js
function removeElement(element) {
  if (element.prev)
    element.prev.next = element.next;
  if (element.next)
    element.next.prev = element.prev;
  if (element.parent) {
    const childs = element.parent.children;
    const childsIndex = childs.lastIndexOf(element);
    if (childsIndex !== -1) {
      childs.splice(childsIndex, 1);
    }
  }
  element.next = null;
  element.prev = null;
  element.parent = null;
}
function isInclusiveAncestor(node, target) {
  if (!("children" in node))
    return node === target;
  let list = node.children;
  let index = 0;
  let pending;
  for (let current = target; current !== null && current !== node.parent; current = current.parent) {
    if (current === node)
      return true;
    if (index === list.length) {
      const next = pending?.pop();
      if (next === void 0)
        return false;
      list = next;
      index = 0;
    }
    const descendant = list[index++];
    if ("children" in descendant && descendant.children.length > 0) {
      if (index === list.length) {
        list = descendant.children;
        index = 0;
      } else {
        pending ??= [];
        pending.push(descendant.children);
      }
    }
  }
  return false;
}
function replaceElement(element, replacement) {
  if (isInclusiveAncestor(replacement, element))
    return;
  removeElement(replacement);
  replacement.prev = element.prev;
  if (replacement.prev) {
    replacement.prev.next = replacement;
  }
  replacement.next = element.next;
  if (replacement.next) {
    replacement.next.prev = replacement;
  }
  replacement.parent = element.parent;
  if (replacement.parent) {
    const { children } = replacement.parent;
    const elementIndex = children.lastIndexOf(element);
    if (elementIndex === -1) {
      return;
    }
    children[elementIndex] = replacement;
    element.parent = null;
  }
  element.prev = null;
  element.next = null;
}
function appendChild(parent, child) {
  if (isInclusiveAncestor(child, parent))
    return;
  removeElement(child);
  child.next = null;
  child.parent = parent;
  parent.children.push(child);
  if (parent.children.length > 1) {
    const sibling = parent.children[parent.children.length - 2];
    sibling.next = child;
    child.prev = sibling;
  } else {
    child.prev = null;
  }
}
function append(element, next) {
  if (isInclusiveAncestor(next, element))
    return;
  removeElement(next);
  const { parent } = element;
  const currentNext = element.next;
  next.next = currentNext;
  next.prev = element;
  element.next = next;
  next.parent = parent;
  if (currentNext) {
    currentNext.prev = next;
    if (parent) {
      const childs = parent.children;
      childs.splice(childs.lastIndexOf(currentNext), 0, next);
    }
  } else if (parent) {
    parent.children.push(next);
  }
}
function prependChild(parent, child) {
  if (isInclusiveAncestor(child, parent))
    return;
  removeElement(child);
  child.parent = parent;
  child.prev = null;
  parent.children.unshift(child);
  if (parent.children.length === 1) {
    child.next = null;
  } else {
    const [, sibling] = parent.children;
    sibling.prev = child;
    child.next = sibling;
  }
}
function prepend(element, previous) {
  if (isInclusiveAncestor(previous, element))
    return;
  removeElement(previous);
  const { parent } = element;
  if (parent) {
    const childs = parent.children;
    childs.splice(childs.indexOf(element), 0, previous);
  }
  if (element.prev) {
    element.prev.next = previous;
  }
  previous.parent = parent;
  previous.prev = element.prev;
  previous.next = element;
  element.prev = previous;
}

// node_modules/htmlparser2/dist/index.js
function parseDocument(data, options) {
  const handler = new DomHandler(void 0, options);
  new Parser(handler, options).end(data);
  return handler.root;
}

// node_modules/entities/dist/escape.js
function getEscape2(char) {
  return char === 34 ? "&quot;" : char === 38 ? "&amp;" : char === 39 ? "&apos;" : char === 60 ? "&lt;" : char === 62 ? "&gt;" : "&nbsp;";
}
var XML_BITSET_VALUE2 = 1342177476;
var xmlEncodeRegex2 = /["&'<>\u0080-\uFFFF]/g;
function isXmlEscapable2(code) {
  return code >= 128 || code >= 32 && code < 64 && (XML_BITSET_VALUE2 >>> code & 1) === 1;
}
function encodeXML2(input) {
  const { length } = input;
  let out;
  let last2 = 0;
  let index = 0;
  while (index < length) {
    const char = input.charCodeAt(index);
    if (!isXmlEscapable2(char)) {
      const bound = Math.min(index + 32, length);
      let next = index + 1;
      while (next < bound && !isXmlEscapable2(input.charCodeAt(next))) {
        next++;
      }
      if (next < bound) {
        index = next;
        continue;
      }
      if (next >= length)
        break;
      xmlEncodeRegex2.lastIndex = next;
      if (!xmlEncodeRegex2.test(input))
        break;
      index = xmlEncodeRegex2.lastIndex - 1;
      continue;
    }
    if (out === void 0)
      out = input.substring(0, index);
    else if (last2 !== index)
      out += input.substring(last2, index);
    if (char < 64) {
      out += getEscape2(char);
      last2 = index += 1;
      continue;
    }
    const cp = input.codePointAt(index);
    out += `&#x${cp.toString(16)};`;
    if (cp !== char)
      index++;
    last2 = index += 1;
  }
  if (out === void 0)
    return input;
  if (last2 < length)
    out += input.substr(last2);
  return out;
}
function escapeWithRegex2(re, data) {
  re.lastIndex = 0;
  if (!re.test(data))
    return data;
  let out = "";
  let last2 = 0;
  do {
    const index = re.lastIndex - 1;
    if (last2 !== index)
      out += data.substring(last2, index);
    const char = data.charCodeAt(index);
    out += getEscape2(char);
    last2 = index + 1;
  } while (re.test(data));
  return out + data.substring(last2);
}
var attributeEscapeRegex2 = /["&\u{A0}]/gu;
function escapeAttribute2(data) {
  return escapeWithRegex2(attributeEscapeRegex2, data);
}
var textEscapeRegex2 = /[&<>\u{A0}]/gu;
function escapeText2(data) {
  return escapeWithRegex2(textEscapeRegex2, data);
}

// node_modules/entities/dist/index.js
var EntityLevel2;
(function(EntityLevel3) {
  EntityLevel3[EntityLevel3["XML"] = 0] = "XML";
  EntityLevel3[EntityLevel3["HTML"] = 1] = "HTML";
})(EntityLevel2 || (EntityLevel2 = {}));
var EncodingMode2;
(function(EncodingMode3) {
  EncodingMode3[EncodingMode3["UTF8"] = 0] = "UTF8";
  EncodingMode3[EncodingMode3["ASCII"] = 1] = "ASCII";
  EncodingMode3[EncodingMode3["Extensive"] = 2] = "Extensive";
  EncodingMode3[EncodingMode3["Attribute"] = 3] = "Attribute";
  EncodingMode3[EncodingMode3["Text"] = 4] = "Text";
})(EncodingMode2 || (EncodingMode2 = {}));

// node_modules/dom-serializer/dist/foreign-names.js
var elementNames2 = new Map("altGlyph altGlyphDef altGlyphItem animateColor animateMotion animateTransform clipPath feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence foreignObject glyphRef linearGradient radialGradient textPath".split(" ").map((name) => [name.toLowerCase(), name]));
var attributeNames2 = new Map("definitionURL attributeName attributeType baseFrequency baseProfile calcMode clipPathUnits diffuseConstant edgeMode filterUnits glyphRef gradientTransform gradientUnits kernelMatrix kernelUnitLength keyPoints keySplines keyTimes lengthAdjust limitingConeAngle markerHeight markerUnits markerWidth maskContentUnits maskUnits numOctaves pathLength patternContentUnits patternTransform patternUnits pointsAtX pointsAtY pointsAtZ preserveAlpha preserveAspectRatio primitiveUnits refX refY repeatCount repeatDur requiredExtensions requiredFeatures specularConstant specularExponent spreadMethod startOffset stdDeviation stitchTiles surfaceScale systemLanguage tableValues targetX targetY textLength viewBox viewTarget xChannelSelector yChannelSelector zoomAndPan".split(" ").map((name) => [name.toLowerCase(), name]));

// node_modules/dom-serializer/dist/index.js
var unencodedElements2 = new Set("style script xmp iframe noembed noframes plaintext noscript".split(" "));
var voidElements3 = new Set("area base basefont br col command embed frame hr img input isindex keygen link meta param source track wbr".split(" "));
var foreignElements2 = /* @__PURE__ */ new Set(["svg", "math"]);
var foreignModeIntegrationPoints2 = new Set("mi mo mn ms mtext annotation-xml foreignObject desc title".split(" "));
function render2(node, options = {}) {
  const nodes = "length" in node ? node : [node];
  const xmlMode = options.xmlMode ?? false;
  let output = "";
  for (let index = 0; index < nodes.length; index++) {
    output += renderNode2(nodes[index], options, xmlMode);
  }
  return output;
}
var dist_default2 = render2;
function renderChildren2(children, options, xmlMode) {
  let output = "";
  for (let index = 0; index < children.length; index++) {
    output += renderNode2(children[index], options, xmlMode);
  }
  return output;
}
function renderNode2(node, options, xmlMode) {
  switch (node.type) {
    case Root: {
      return renderChildren2(node.children, options, xmlMode);
    }
    case Directive: {
      return `<${node.data}>`;
    }
    case Comment: {
      return `<!--${node.data}-->`;
    }
    case CDATA: {
      return `<![CDATA[${node.children[0].data}]]>`;
    }
    case Script:
    case Style:
    case Tag: {
      return renderTag(node, options, xmlMode);
    }
    case Text: {
      const element = node;
      const data = element.data || "";
      if ((options.encodeEntities ?? options.decodeEntities) !== false && !(!xmlMode && element.parent && unencodedElements2.has(element.parent.name))) {
        return xmlMode || options.encodeEntities !== "utf8" ? encodeXML2(data) : escapeText2(data);
      }
      return data;
    }
  }
}
function renderTag(element, options, xmlMode) {
  if (xmlMode === "foreign") {
    element.name = elementNames2.get(element.name) ?? element.name;
    if (element.parent && foreignModeIntegrationPoints2.has(element.parent.name)) {
      xmlMode = false;
    }
  }
  if (!xmlMode && foreignElements2.has(element.name)) {
    xmlMode = "foreign";
  }
  const { name, children } = element;
  const isVoid = !xmlMode && voidElements3.has(name);
  let tag = `<${name}${formatAttributes2(element.attribs, options, xmlMode)}`;
  if (children.length === 0 && (xmlMode ? options.selfClosingTags !== false : options.selfClosingTags && isVoid)) {
    tag += xmlMode ? "/>" : " />";
  } else {
    tag += ">";
    if (children.length > 0) {
      tag += renderChildren2(children, options, xmlMode);
    }
    if (!isVoid) {
      tag += `</${name}>`;
    }
  }
  return tag;
}
function replaceQuotes2(value) {
  return value.replaceAll('"', "&quot;");
}
function formatAttributes2(attributes, options, xmlMode) {
  if (!attributes)
    return "";
  const encode = (options.encodeEntities ?? options.decodeEntities) === false ? replaceQuotes2 : xmlMode || options.encodeEntities !== "utf8" ? encodeXML2 : escapeAttribute2;
  const isForeign = xmlMode === "foreign";
  const showEmpty = !!(options.emptyAttrs ?? xmlMode);
  let result = "";
  for (const key in attributes) {
    if (!Object.hasOwn(attributes, key))
      continue;
    const value = attributes[key];
    const k4 = isForeign ? attributeNames2.get(key) ?? key : key;
    result += !showEmpty && (value == null || value === "") ? ` ${k4}` : ` ${k4}="${encode(value == null ? "" : String(value))}"`;
  }
  return result;
}

// vendor/openpaper-core/src/html/sanitize.ts
var DROP_TAGS = /* @__PURE__ */ new Set(["script", "iframe", "object", "embed", "link", "meta", "base", "frame", "frameset", "noscript"]);
var URL_ATTRS = /* @__PURE__ */ new Set(["href", "xlink:href", "src", "action", "formaction", "data"]);
var ANIMATION_TAGS = /* @__PURE__ */ new Set(["set", "animate", "animatemotion", "animatetransform"]);
function safeUrl(value) {
  const v = value.replace(/[\u0000- ]+/g, "").toLowerCase();
  return !(v.startsWith("javascript:") || v.startsWith("vbscript:") || v.startsWith("data:text/html"));
}
function animatesUrl(el) {
  const target = Object.entries(el.attribs).find(([k4]) => k4.toLowerCase() === "attributename")?.[1];
  return !!target && URL_ATTRS.has(target.trim().toLowerCase());
}
function cleanNodes(nodes) {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    if (node.type === "script" || node.type === "style" || node.type === "tag") {
      const el = node;
      const name = el.name.toLowerCase();
      if (DROP_TAGS.has(name) || node.type === "script" || ANIMATION_TAGS.has(name) && animatesUrl(el)) {
        nodes.splice(i, 1);
        continue;
      }
      for (const attr2 of Object.keys(el.attribs)) {
        const lower = attr2.toLowerCase();
        if (lower.startsWith("on")) delete el.attribs[attr2];
        else if (URL_ATTRS.has(lower) && !safeUrl(el.attribs[attr2])) delete el.attribs[attr2];
        else if (lower === "style" && /expression\s*\(|javascript:/i.test(el.attribs[attr2])) delete el.attribs[attr2];
      }
      cleanNodes(el.children);
    } else if (node.type === "directive" || node.type === "cdata" || node.type === "comment") {
      nodes.splice(i, 1);
    }
  }
}
function sanitizeSvg(markup2) {
  const doc = parseDocument(markup2, { xmlMode: true, recognizeSelfClosing: true });
  cleanNodes(doc.children);
  return dist_default2(doc.children, { xmlMode: true, selfClosingTags: true });
}

// vendor/openpaper-core/src/animation/keyframes.ts
var RESERVED_PREFIX = "op-";
var MAX_NAME = 100;
var MAX_BODY = 2e4;
var NAME = /^-?[_a-zA-Z][\w-]*$/;
var NOT_NAMES = /* @__PURE__ */ new Set(["none", "initial", "inherit", "unset", "revert", "revert-layer", "default"]);
var SELECTOR = /^(?:(?:entry|exit|cover|contain|entry-crossing|exit-crossing)\s+)?(?:from|to|-?\d*\.?\d+%)$/i;
var UNSAFE_VALUE = /[{}<\\\n\r\f]|expression\s*\(|javascript:/i;
var PROPERTY = /^(--[A-Za-z0-9_-]+|-?[a-z][a-z0-9-]*)$/;
function safeDeclaration(prop, value) {
  if (!PROPERTY.test(prop) || UNSAFE_VALUE.test(value)) return false;
  return (value.match(/"/g)?.length ?? 0) % 2 === 0 && (value.match(/'/g)?.length ?? 0) % 2 === 0;
}
var KeyframesError = class extends Error {
};
function keyframesName(raw) {
  let name = raw.trim().replace(/^["']|["']$/g, "");
  if (!NAME.test(name) || NOT_NAMES.has(name.toLowerCase()) || name.length > MAX_NAME) return null;
  if (name.startsWith(RESERVED_PREFIX)) name = `design-${name}`;
  return name;
}
function cssBlocks(css) {
  const out = [];
  let prelude = "";
  let body = "";
  let depth = 0;
  let quote = null;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (quote) {
      if (depth) body += ch;
      else prelude += ch;
      if (ch === "\\" && i + 1 < css.length) {
        const next = css[++i];
        if (depth) body += next;
        else prelude += next;
      } else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end === -1 ? css.length : end + 1;
      continue;
    }
    if (ch === "\\" && i + 1 < css.length) {
      const pair = ch + css[++i];
      if (depth) body += pair;
      else prelude += pair;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    if (ch === "{") {
      if (depth++ === 0) continue;
    } else if (ch === "}") {
      if (depth === 0) continue;
      if (--depth === 0) {
        out.push([prelude.trim(), body]);
        prelude = "";
        body = "";
        continue;
      }
    } else if (ch === ";" && depth === 0) {
      prelude = "";
      continue;
    }
    if (depth) body += ch;
    else prelude += ch;
  }
  return out;
}
function normalizeKeyframesBody(body) {
  if (body.length > MAX_BODY) throw new KeyframesError(`Keyframes are limited to ${MAX_BODY} characters.`);
  const parts = [];
  for (const [prelude, decls] of cssBlocks(body)) {
    const selectors2 = prelude.split(",").map((s) => s.trim().toLowerCase());
    if (!selectors2.length || !selectors2.every((s) => SELECTOR.test(s))) {
      throw new KeyframesError(`"${prelude}" is not a keyframe selector (use from, to or percentages).`);
    }
    const out = [];
    for (const [prop, value] of Object.entries(parseInlineStyle(decls))) {
      const name = toKebabCase(prop);
      if (safeDeclaration(name, value)) out.push(`${name}: ${value};`);
    }
    parts.push(`${selectors2.join(", ")}{${out.join(" ")}}`);
  }
  if (!parts.length) throw new KeyframesError('Keyframes need at least one step, e.g. "from { opacity: 0 } to { opacity: 1 }".');
  return parts.join(" ");
}
function keyframesFromCss(css, warnings = []) {
  const out = /* @__PURE__ */ new Map();
  const visit = (text2) => {
    for (const [prelude, body] of cssBlocks(text2)) {
      const m = /^@(-webkit-|-moz-)?keyframes\s+(.+)$/i.exec(prelude);
      if (m) {
        const name = keyframesName(m[2]);
        if (!name) {
          warnings.push(`Skipped @keyframes with an unusable name: ${m[2]}`);
          continue;
        }
        if (m[1] && out.has(name)) continue;
        try {
          out.set(name, { name, css: normalizeKeyframesBody(body) });
        } catch (error) {
          warnings.push(`@keyframes ${name}: ${error.message}`);
        }
      } else if (/^@(media|supports|layer|container)\b/i.test(prelude)) visit(body);
    }
  };
  visit(css);
  return [...out.values()];
}
function keyframesCss(keyframes) {
  const rules = [];
  for (const k4 of keyframes) {
    if (keyframesName(k4.name) !== k4.name) continue;
    try {
      rules.push(`@keyframes ${k4.name}{${normalizeKeyframesBody(k4.css)}}`);
    } catch {
    }
  }
  return rules.join("\n").replace(/</g, "\\3c ");
}
var NOT_A_NAME = /* @__PURE__ */ new Set([
  ...NOT_NAMES,
  "linear",
  "ease",
  "ease-in",
  "ease-out",
  "ease-in-out",
  "step-start",
  "step-end",
  "infinite",
  "normal",
  "reverse",
  "alternate",
  "alternate-reverse",
  "forwards",
  "backwards",
  "both",
  "running",
  "paused",
  "auto"
]);
function splitTop(value, sep3) {
  const out = [];
  let depth = 0;
  let quote = null;
  let current = "";
  for (const ch of value) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    const splits = depth === 0 && (sep3 === " " ? /\s/.test(ch) : ch === sep3);
    if (splits) {
      if (current.trim()) out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}
function nameIndex(tokens) {
  return tokens.findIndex((t) => {
    if (/^["']/.test(t)) return true;
    if (t.includes("(") || /^-?[\d.]+(m?s)?$/i.test(t)) return false;
    return NAME.test(t) && !NOT_A_NAME.has(t.toLowerCase());
  });
}
function animationNames(prop, value) {
  if (!value) return [];
  const names = [];
  for (const part of splitTop(value, ",")) {
    if (prop === "animationName") {
      const n = part.replace(/^["']|["']$/g, "");
      if (n && !NOT_NAMES.has(n.toLowerCase())) names.push(n);
      continue;
    }
    const tokens = splitTop(part, " ");
    const i = nameIndex(tokens);
    if (i >= 0) names.push(tokens[i].replace(/^["']|["']$/g, ""));
  }
  return names;
}
function renameAnimationValue(prop, value, renames) {
  if (!renames.size) return value;
  let changed = false;
  const parts = splitTop(value, ",").map((part) => {
    if (prop === "animationName") {
      const to2 = renames.get(part.replace(/^["']|["']$/g, ""));
      if (!to2) return part;
      changed = true;
      return to2;
    }
    const tokens = splitTop(part, " ");
    const i = nameIndex(tokens);
    const to = i >= 0 ? renames.get(tokens[i].replace(/^["']|["']$/g, "")) : void 0;
    if (!to) return part;
    tokens[i] = to;
    changed = true;
    return tokens.join(" ");
  });
  return changed ? parts.join(", ") : value;
}
var ANIMATION_DECL = /(animation(?:-name)?\s*:\s*)([^;"'>]+)/gi;
function svgAnimationNames(markup2) {
  if (!markup2 || !/animation/i.test(markup2)) return [];
  const out = [];
  for (const m of markup2.matchAll(ANIMATION_DECL)) {
    out.push(...animationNames(/-name/i.test(m[1]) ? "animationName" : "animation", m[2].trim()));
  }
  return out;
}
function renameSvgAnimations(markup2, renames) {
  if (!renames.size || !/animation/i.test(markup2)) return markup2;
  return markup2.replace(ANIMATION_DECL, (_m, head, value) => {
    const trailing = /\s*$/.exec(value)[0];
    return head + renameAnimationValue(/-name/i.test(head) ? "animationName" : "animation", value.trim(), renames) + trailing;
  });
}
function mergeKeyframes(existing, incoming, mode) {
  const list = [...existing];
  const renames = /* @__PURE__ */ new Map();
  let changed = false;
  const taken = /* @__PURE__ */ new Set([...existing.map((k4) => k4.name), ...incoming.map((k4) => k4.name)]);
  for (const k4 of incoming) {
    const i = list.findIndex((e4) => e4.name === k4.name);
    if (i < 0) {
      list.push({ ...k4 });
      changed = true;
    } else if (list[i].css === k4.css) {
      continue;
    } else if (mode === "replace") {
      list[i] = { ...k4 };
      changed = true;
    } else {
      const twin = list.find((e4) => e4.css === k4.css && e4.name.startsWith(`${k4.name}-`) && /^\d+$/.test(e4.name.slice(k4.name.length + 1)));
      if (twin) {
        renames.set(k4.name, twin.name);
        continue;
      }
      let n = 2;
      while (taken.has(`${k4.name}-${n}`)) n++;
      const name = `${k4.name}-${n}`;
      taken.add(name);
      renames.set(k4.name, name);
      list.push({ name, css: k4.css });
      changed = true;
    }
  }
  return { keyframes: changed ? list : [...existing], renames, changed };
}

// vendor/openpaper-core/src/html/svg.ts
var STRIP_ELEMENTS = /* @__PURE__ */ new Set(["title", "desc", "metadata", "foreignobject", "script"]);
var TEXT_ELEMENTS = /* @__PURE__ */ new Set(["text", "tspan", "textpath"]);
function inlineSvgStyles(root, keyframes) {
  const styles = [];
  const collect = (nodes) => {
    for (const n of nodes) {
      if (!(n instanceof Element2)) continue;
      if (n.name.toLowerCase() === "style") styles.push(n);
      else collect(n.children);
    }
  };
  collect(root.children);
  if (!styles.length) return;
  const rules = [];
  for (const s of styles) {
    const css = s.children.map((c2) => c2 instanceof Text2 ? c2.data : "").join("");
    if (keyframes) keyframes.push(...keyframesFromCss(css));
    for (const [prelude, body] of cssBlocks(css)) {
      if (prelude.startsWith("@")) continue;
      for (const sel of prelude.split(",")) rules.push({ selector: sel.trim(), decls: body.trim().replace(/;?\s*$/, "") });
    }
  }
  const matches = (el, selector) => {
    if (/^\.[\w-]+$/.test(selector)) return (el.attribs.class ?? "").split(/\s+/).includes(selector.slice(1));
    if (/^#[\w-]+$/.test(selector)) return el.attribs.id === selector.slice(1);
    if (/^[a-zA-Z][\w-]*$/.test(selector)) return el.name.toLowerCase() === selector.toLowerCase();
    return false;
  };
  const apply = (nodes) => {
    for (const n of nodes) {
      if (!(n instanceof Element2)) continue;
      const decls = rules.filter((r2) => r2.decls && matches(n, r2.selector)).map((r2) => r2.decls);
      if (decls.length) {
        const own = n.attribs.style ? `; ${n.attribs.style}` : "";
        n.attribs.style = `${decls.join("; ")}${own}`;
      }
      delete n.attribs.class;
      apply(n.children);
    }
  };
  apply(root.children);
  for (const s of styles) {
    const parent = s.parent;
    if (parent) parent.children = parent.children.filter((c2) => c2 !== s);
  }
}
function num4(value) {
  if (!value) return null;
  const m = /^\s*(-?\d*\.?\d+)(px)?\s*$/.exec(value);
  return m ? Number(m[1]) : null;
}
function clean(nodes, inText) {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n instanceof Text2) {
      if (!inText && !n.data.trim()) nodes.splice(i, 1);
      else if (!inText) n.data = n.data.replace(/\s+/g, " ");
      continue;
    }
    if (n.type === "comment" || n.type === "directive" || n.type === "cdata") {
      nodes.splice(i, 1);
      continue;
    }
    if (!(n instanceof Element2)) continue;
    const name = n.name.toLowerCase();
    if (STRIP_ELEMENTS.has(name)) {
      nodes.splice(i, 1);
      continue;
    }
    for (const key of Object.keys(n.attribs)) {
      const lower = key.toLowerCase();
      if (lower.startsWith("data-") || lower.startsWith("sodipodi:") || lower.startsWith("inkscape:") || lower.startsWith("sketch:") || lower === "xmlns:sodipodi" || lower === "xmlns:inkscape" || lower === "xmlns:sketch" || n.attribs[key] === "") {
        delete n.attribs[key];
      }
    }
    if (name === "use") {
      for (const key of ["href", "xlink:href"]) {
        const v = n.attribs[key];
        if (v && !v.startsWith("#") && !v.startsWith("data:")) delete n.attribs[key];
      }
    }
    clean(n.children, inText || TEXT_ELEMENTS.has(name));
  }
}
function cleanSvgMarkup(markup2, keyframes) {
  const safe = sanitizeSvg(markup2);
  const doc = parseDocument(safe, { xmlMode: true, recognizeSelfClosing: true });
  clean(doc.children, false);
  const root = doc.children.find((n) => n instanceof Element2 && n.name.toLowerCase() === "svg");
  if (!root) return '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
  inlineSvgStyles(root, keyframes);
  root.attribs.xmlns ??= "http://www.w3.org/2000/svg";
  delete root.attribs["layer-name"];
  const vbKey = Object.keys(root.attribs).find((k4) => k4.toLowerCase() === "viewbox");
  const vb = vbKey ? root.attribs[vbKey].trim().split(/[\s,]+/).map(Number) : null;
  const w = num4(root.attribs.width);
  const h = num4(root.attribs.height);
  if (vb && vb.length === 4 && vb.every(Number.isFinite)) {
    if (vbKey !== "viewBox") {
      root.attribs.viewBox = root.attribs[vbKey];
      delete root.attribs[vbKey];
    }
    if (root.attribs.width === void 0 && root.attribs.height === void 0) {
      root.attribs.width = String(vb[2]);
      root.attribs.height = String(vb[3]);
    }
  } else if (w !== null && h !== null) {
    root.attribs.viewBox = `0 0 ${w} ${h}`;
  }
  return dist_default2(doc.children.filter((n) => n === root), { xmlMode: true, selfClosingTags: true });
}
function scopeSvgIds(markup2, prefix) {
  const ids = /* @__PURE__ */ new Set();
  for (const m of markup2.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)) ids.add(m[1]);
  if (!ids.size) return markup2;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let out = markup2;
  for (const id of ids) {
    const e4 = esc(id);
    out = out.replace(new RegExp(`(\\bid\\s*=\\s*["'])${e4}(["'])`, "g"), (_, a, b) => `${a}${prefix}${id}${b}`).replace(new RegExp(`url\\(\\s*(["']?)#${e4}\\1\\s*\\)`, "g"), () => `url(#${prefix}${id})`).replace(new RegExp(`((?:xlink:)?href\\s*=\\s*["'])#${e4}(["'])`, "g"), (_, a, b) => `${a}#${prefix}${id}${b}`);
  }
  return out;
}

// vendor/openpaper-core/src/load.ts
function loadDocument(raw) {
  const doc = normalizeDocument(raw);
  const found = [];
  for (const node of Object.values(doc.nodes)) if (node.svg) node.svg = cleanSvgMarkup(node.svg, found);
  const known = new Set(doc.keyframes.map((k4) => k4.name));
  for (const k4 of found) {
    if (known.has(k4.name)) continue;
    known.add(k4.name);
    doc.keyframes.push(k4);
  }
  return doc;
}

// vendor/openpaper-core/src/shaders/props.ts
var SHADER_DEFAULT_SIZE = { width: 800, height: 600 };
var NON_PROP_PARAMS = /* @__PURE__ */ new Set(["colorBack"]);
function paramNames(s) {
  return new Set(s.params.map((p4) => p4.name));
}
function shaderPresetProps(s, presetName = "Default") {
  const preset = shaderPresets(s).find((p4) => p4.name.toLowerCase() === presetName.toLowerCase()) ?? shaderPresets(s)[0];
  const names = paramNames(s);
  const props = {};
  for (const [k4, v] of Object.entries(preset?.params ?? {})) {
    if (!names.has(k4) || NON_PROP_PARAMS.has(k4)) continue;
    props[k4] = Array.isArray(v) ? [...v] : v;
  }
  for (const g of s.groups) {
    if (!g.optional || !g.enable) continue;
    const keys = Object.keys(g.enable);
    if (keys.every((k4) => !props[k4])) for (const k4 of keys) delete props[k4];
  }
  const back = preset?.params.colorBack;
  const background = typeof back === "string" && !isTransparent(back) ? back : null;
  return { props, background };
}
function isTransparent(color2) {
  const c2 = parse_default(color2);
  return !c2 || (c2.alpha ?? 1) === 0;
}
function coerceShaderProp(param, raw) {
  switch (param.kind) {
    case "number": {
      const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number.parseFloat(raw) : Number.NaN;
      if (!Number.isFinite(n)) throw new Error(`${param.name} must be a number between ${param.min} and ${param.max}.`);
      const clamped = Math.min(param.max, Math.max(param.min, n));
      return param.step >= 1 ? Math.round(clamped) : clamped;
    }
    case "enum": {
      const v = String(raw);
      const match = param.options.find((o) => o.toLowerCase() === v.toLowerCase());
      if (!match) throw new Error(`${param.name} must be one of: ${param.options.join(", ")}.`);
      return match;
    }
    case "boolean":
      if (typeof raw === "boolean") return raw;
      if (raw === "" || raw === "true" || raw === "1" || raw === "on") return true;
      if (raw === "false" || raw === "0" || raw === "off") return false;
      throw new Error(`${param.name} must be true or false.`);
    case "color": {
      const v = String(raw).trim();
      if (!isColorLike(v)) throw new Error(`${param.name} must be a CSS color (e.g. "#ff8800").`);
      return v;
    }
    case "colors": {
      const list = Array.isArray(raw) ? raw.map(String) : splitColorList(String(raw));
      const bad = list.find((c2) => !isColorLike(c2));
      if (bad !== void 0) throw new Error(`${param.name} has an invalid color: "${bad}".`);
      if (!list.length) throw new Error(`${param.name} needs at least one color.`);
      return list.slice(0, param.max);
    }
    case "image":
      return String(raw).trim();
  }
}
function isColorLike(v) {
  return /^var\(--[A-Za-z0-9_-]+(\s*,[^)]*)?\)$/.test(v) || !!parse_default(v);
}
function splitColorList(text2) {
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of text2.trim()) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === "," || /\s/.test(ch))) {
      if (cur) out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
function applyShaderPropsPatch(s, current, patch) {
  const byName = new Map(s.params.map((p4) => [p4.name.toLowerCase(), p4]));
  const next = { ...current };
  for (const [key, raw] of Object.entries(patch)) {
    if (key === "frame") {
      if (raw === null) delete next.frame;
      else next.frame = Math.max(0, Number(raw) || 0);
      continue;
    }
    const param = byName.get(key.toLowerCase());
    if (!param) {
      throw new Error(`${s.label} has no parameter "${key}". Parameters: ${s.params.map((p4) => p4.name).join(", ")}.`);
    }
    if (raw === null || raw === void 0) delete next[param.name];
    else next[param.name] = coerceShaderProp(param, raw);
  }
  return next;
}
function shaderColorToHex(value, tokens = []) {
  const literal = value.includes("var(") ? resolveTokenValue(value, tokens) : value;
  const c2 = parse_default(literal);
  if (!c2) return "#808080";
  return (c2.alpha ?? 1) < 1 ? formatHex8(c2) : formatHex(c2);
}
var svgDataUrl = (svg) => `data:image/svg+xml,${encodeURIComponent(svg)}`;
var DEFAULT_SHADER_IMAGE = svgDataUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200" viewBox="0 0 1600 1200"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1d2b6f"/><stop offset=".55" stop-color="#ef6a5b"/><stop offset="1" stop-color="#ffd79c"/></linearGradient><linearGradient id="h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2d6e5c"/><stop offset="1" stop-color="#0f3530"/></linearGradient></defs><rect width="1600" height="1200" fill="url(#s)"/><circle cx="1090" cy="560" r="190" fill="#fff2c2"/><path d="M0 820C260 700 480 720 720 800S1200 900 1600 760V1200H0Z" fill="#3f8169"/><path d="M0 960C320 860 620 900 900 980S1360 1060 1600 950V1200H0Z" fill="url(#h)"/><g fill="#0c2622"><path d="M260 1000l40-150 40 150z"/><path d="M330 1010l50-190 50 190z"/><path d="M1240 1030l45-170 45 170z"/></g><g fill="#fff" opacity=".85"><circle cx="300" cy="230" r="3"/><circle cx="520" cy="150" r="2"/><circle cx="760" cy="260" r="2.5"/><circle cx="1420" cy="190" r="3"/></g></svg>'
);
var DEFAULT_SHADER_LOGO = svgDataUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><path d="M256 24C280 170 342 232 488 256C342 280 280 342 256 488C232 342 170 280 24 256C170 232 232 170 256 24Z" fill="#000"/></svg>'
);
function shaderRenderProps(s, props, opts = {}) {
  const out = {};
  const stored = props ?? {};
  for (const p4 of s.params) {
    const v = stored[p4.name];
    if (v === void 0) continue;
    if (p4.kind === "color" && typeof v === "string") out[p4.name] = shaderColorToHex(v, opts.tokens);
    else if (p4.kind === "colors" && Array.isArray(v)) out[p4.name] = v.length ? v.map((c2) => shaderColorToHex(c2, opts.tokens)) : ["#00000000"];
    else if (p4.kind === "image" && typeof v === "string") out[p4.name] = v && opts.resolveUrl ? opts.resolveUrl(v) : v;
    else out[p4.name] = v;
  }
  for (const g of s.groups) {
    if (!g.optional || !g.enable) continue;
    for (const k4 of Object.keys(g.enable)) if (out[k4] === void 0) out[k4] = 0;
  }
  if (typeof stored.frame === "number") out.frame = stored.frame;
  if (shaderHasColorBack(s)) out.colorBack = "#00000000";
  if (!out.image && s.category === "image") out.image = DEFAULT_SHADER_IMAGE;
  if (!out.image && s.name === "Heatmap") out.image = DEFAULT_SHADER_LOGO;
  return out;
}

// vendor/openpaper-core/src/model/ops.ts
var OpError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "OpError";
  }
};
var CONTAINER_COMPONENTS = /* @__PURE__ */ new Set(["PageRoot", "Frame"]);
function canHaveChildren(node) {
  return !!node && CONTAINER_COMPONENTS.has(node.component);
}
function defaultLabel(n) {
  switch (n.component) {
    case "Text": {
      const t = (n.textValue ?? "").replace(/\s+/g, " ").trim();
      return t ? t.slice(0, 50) : "Text";
    }
    case "Image":
      return "Image";
    case "SVG":
      return "SVG";
    case "Video":
      return "Video";
    case "Lottie":
      return "Lottie";
    case "Embed":
      return "Embed";
    default:
      return shaderDef(n.component)?.label ?? "Frame";
  }
}
function clampIndex(index, length) {
  if (index === void 0 || index < 0 || index > length) return length;
  return Math.floor(index);
}
function createSubtree(tx, parentId, input, index) {
  const parent = tx.getNode(parentId);
  if (!parent) throw new OpError(`Node not found: "${parentId}"`);
  if (!canHaveChildren(parent)) {
    throw new OpError(`Node "${parentId}" is a ${parent.component} and cannot have children.`);
  }
  const root = buildRecords(tx, input, parentId);
  tx.updateNode(parentId, (p4) => {
    p4.children.splice(clampIndex(index, p4.children.length), 0, root.id);
  });
  return root;
}
function buildRecords(tx, input, parentId) {
  const id = tx.nextNodeId();
  const record = {
    id,
    component: input.component,
    label: (input.label?.trim() || defaultLabel(input)).slice(0, 500),
    parentId,
    children: [],
    styles: { ...input.styles ?? {} },
    isVisible: input.isVisible ?? true,
    isLocked: input.isLocked ?? false
  };
  if (input.textValue !== void 0) record.textValue = input.textValue;
  if (input.src !== void 0) record.src = input.src;
  if (input.svg !== void 0) record.svg = input.svg;
  if (input.html !== void 0) record.html = input.html;
  if (input.attrs && Object.keys(input.attrs).length) record.attrs = { ...input.attrs };
  const shader = shaderDef(input.component);
  if (shader) {
    try {
      record.props = applyShaderPropsPatch(shader, {}, input.props ?? {});
    } catch (error) {
      throw new OpError(error instanceof Error ? error.message : String(error));
    }
  }
  tx.putNode(record);
  if (input.children?.length) {
    if (!CONTAINER_COMPONENTS.has(input.component)) {
      throw new OpError(`A ${input.component} node cannot have children.`);
    }
    for (const child of input.children) {
      const c2 = buildRecords(tx, child, id);
      record.children.push(c2.id);
    }
    tx.putNode(record);
  }
  return record;
}
function deleteSubtree(tx, id) {
  const node = tx.getNode(id);
  if (!node) throw new OpError(`Node not found: "${id}"`);
  if (node.component === "PageRoot") throw new OpError("Page roots cannot be deleted.");
  const removed = subtreeOf(tx, id).map((n) => n.id);
  if (node.parentId) {
    tx.updateNode(node.parentId, (p4) => {
      p4.children = p4.children.filter((c2) => c2 !== id);
    });
  }
  for (const rid of removed) tx.removeNodeRecord(rid);
  return removed;
}
function moveNode(tx, id, newParentId, index) {
  const node = tx.getNode(id);
  if (!node) throw new OpError(`Node not found: "${id}"`);
  if (node.component === "PageRoot") throw new OpError("Page roots cannot be moved.");
  const parent = tx.getNode(newParentId);
  if (!parent) throw new OpError(`Parent node not found: "${newParentId}"`);
  if (!canHaveChildren(parent)) {
    throw new OpError(`Node "${newParentId}" is a ${parent.component} and cannot have children.`);
  }
  if (newParentId === id || isAncestorOf(tx, id, newParentId)) {
    throw new OpError(`Cannot move "${id}" into itself or one of its descendants.`);
  }
  const oldParentId = node.parentId;
  if (oldParentId) {
    tx.updateNode(oldParentId, (p4) => {
      p4.children = p4.children.filter((c2) => c2 !== id);
    });
  }
  tx.updateNode(newParentId, (p4) => {
    p4.children.splice(clampIndex(index, p4.children.length), 0, id);
  });
  tx.updateNode(id, (n) => {
    n.parentId = newParentId;
  });
}
function duplicateSubtree(tx, id, newParentId, index) {
  const source = tx.getNode(id);
  if (!source) throw new OpError(`Node not found: "${id}"`);
  if (source.component === "PageRoot") throw new OpError("Page roots cannot be duplicated.");
  const parentId = newParentId ?? source.parentId;
  const parent = tx.getNode(parentId);
  if (!parent) throw new OpError(`Parent node not found: "${parentId}"`);
  if (!canHaveChildren(parent)) {
    throw new OpError(`Node "${parentId}" is a ${parent.component} and cannot have children.`);
  }
  if (isAncestorOf(tx, id, parentId) || parentId === id) {
    throw new OpError(`Cannot duplicate "${id}" into itself or one of its descendants.`);
  }
  const idMap = {};
  const cloneRec = (srcId, newParent) => {
    const src = tx.getNode(srcId);
    const newId = tx.nextNodeId();
    idMap[srcId] = newId;
    const copy = {
      ...src,
      id: newId,
      parentId: newParent,
      children: [],
      styles: { ...src.styles },
      ...src.attrs ? { attrs: { ...src.attrs } } : {},
      ...src.textRuns ? { textRuns: cloneRuns(src.textRuns) } : {},
      ...src.props ? { props: structuredClone(src.props) } : {}
    };
    delete copy.imageGeneration;
    if (src.imageGeneration?.status === "ready") copy.imageGeneration = { ...src.imageGeneration };
    tx.putNode(copy);
    copy.children = src.children.filter((c2) => tx.getNode(c2)).map((c2) => cloneRec(c2, newId));
    tx.putNode(copy);
    return newId;
  };
  const rootId = cloneRec(id, parentId);
  const insertAt = index ?? (parentId === source.parentId ? parent.children.indexOf(id) + 1 : void 0);
  tx.updateNode(parentId, (p4) => {
    p4.children.splice(clampIndex(insertAt, p4.children.length), 0, rootId);
  });
  return { rootId, idMap };
}
function patchStyles(tx, id, styles) {
  const node = tx.updateNode(id, (n) => {
    for (const [prop, raw] of Object.entries(styles)) {
      const value = normalizeStyleValue(prop, raw);
      if (value === null) delete n.styles[prop];
      else n.styles[prop] = value;
    }
  });
  if (!node) throw new OpError(`Node not found: "${id}"`);
  return node;
}

// vendor/openpaper-core/src/model/labels.ts
var MAX_STORED_LABEL = 200;
function primaryImageUrl(node) {
  if (node.component === "Image" && node.src) return node.src;
  const bg = node.styles.backgroundImage ?? node.styles.background;
  if (!bg) return null;
  return cssUrls(bg)[0] ?? null;
}
function fileNameFromUrl(url) {
  if (url.startsWith("data:")) return null;
  try {
    const path = url.includes("://") ? new URL(url).pathname : url.split(/[?#]/)[0];
    const name = decodeURIComponent(path.split("/").filter(Boolean).pop() ?? "");
    if (/^[a-f0-9]{32}\.[a-z0-9]+$/i.test(name)) return null;
    return name || null;
  } catch {
    return null;
  }
}
function displayName(node) {
  if (node.component === "PageRoot") return "(page root)";
  if (!node.labelIsModified) {
    if (node.component === "Text") {
      const text2 = node.textValue ?? "";
      if (text2.length > 20) return `${text2.slice(0, 20)}\u2026`;
      const collapsed = text2.replace(/\s+/g, " ").trim();
      if (collapsed) return collapsed;
    } else if (node.component === "Frame" || node.component === "Rectangle" || node.component === "Image") {
      const image2 = primaryImageUrl(node);
      if (image2) return fileNameFromUrl(image2) ?? "Image";
    }
  }
  return node.label.length > MAX_STORED_LABEL ? `${node.label.slice(0, MAX_STORED_LABEL)}\u2026` : node.label;
}

// vendor/openpaper-core/src/render/render-spec.ts
var EMPTY_TEXT = "\u200D";
function rewriteUrls(value, ctx) {
  if (!value.includes("url(")) return value;
  let out = value;
  for (const url of cssUrls(value)) {
    const resolved = ctx.resolveUrl(url);
    if (resolved !== url) out = out.split(url).join(resolved);
  }
  return out;
}
function renderStyle(node, parentKind, ctx) {
  const style = {};
  for (const [k4, v] of Object.entries(node.styles)) {
    if (v === void 0 || v === null || v === "") continue;
    if (k4.startsWith("transition")) continue;
    style[k4] = rewriteUrls(String(v), ctx);
  }
  if (style.display === FREEFORM_DISPLAY) {
    delete style.display;
    style.position ??= "relative";
  }
  if (parentKind === "root") {
    style.position = "absolute";
    style.left ??= "0px";
    style.top ??= "0px";
    delete style.right;
    delete style.bottom;
  } else if (parentKind === "freeform") {
    style.position ??= "absolute";
  }
  if (node.component === "Text") {
    style.whiteSpace ??= "pre-wrap";
    style.overflowWrap ??= "break-word";
  }
  if (isShaderComponent(node.component)) style.position ??= "relative";
  if (!node.isVisible) style.display = "none";
  return style;
}
var EMBED_FRAME_STYLE = { display: "block", width: "100%", height: "100%", border: "0", borderRadius: "inherit", pointerEvents: "none" };
function renderSpec(node, parentKind, ctx) {
  const style = renderStyle(node, parentKind, ctx);
  const attrs = {};
  switch (node.component) {
    case "Text": {
      const text2 = node.textValue ? node.textValue : EMPTY_TEXT;
      if (!node.textRuns?.length || !node.textValue) return { kind: "text", tag: "div", style, text: text2, attrs };
      const runs = node.textRuns.map((r2) => ({ text: r2.text, style: { ...r2.styles } }));
      return { kind: "text", tag: "div", style, text: text2, runs, attrs };
    }
    case "SVG":
      return { kind: "svg", tag: "svg", style, svg: node.svg ?? '<svg xmlns="http://www.w3.org/2000/svg"></svg>', attrs };
    case "Image": {
      if (node.src) attrs.src = ctx.resolveUrl(node.src);
      if (node.attrs?.alt) attrs.alt = node.attrs.alt;
      return { kind: "element", tag: "img", style, attrs };
    }
    case "Video": {
      if (node.src) attrs.src = ctx.resolveUrl(node.src);
      return { kind: "element", tag: "video", style, attrs: { ...attrs, ...playbackAttrs(node) } };
    }
    case "Lottie": {
      if (node.src) attrs.src = ctx.resolveUrl(node.src);
      return { kind: "lottie", tag: "div", style, attrs: { ...attrs, ...playbackAttrs(node) } };
    }
    case "Embed": {
      if (node.src && node.html === void 0) attrs.src = node.src;
      return { kind: "embed", tag: "div", style, attrs };
    }
    default: {
      const shader = shaderDef(node.component);
      if (shader) return { kind: "shader", tag: "div", style, attrs, shader: shader.name };
      return { kind: "element", tag: "div", style, attrs };
    }
  }
}
function playbackAttrs(node) {
  const speed2 = Number(node.attrs?.speed);
  return { loop: node.attrs?.loop === "false" ? "false" : "true", speed: Number.isFinite(speed2) && speed2 > 0 ? String(speed2) : "1" };
}
function contentHash(text2) {
  let h = 2166136261;
  for (let i = 0; i < text2.length; i++) h = Math.imul(h ^ text2.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
function embedFrameUrl(fileId, node) {
  if (node.html === void 0) return node.src ?? "about:blank";
  return embedPath(fileId, node.id, contentHash(node.html));
}
function embedSandbox(frameUrl, editorOrigin) {
  try {
    const url = new URL(frameUrl, editorOrigin);
    if (url.origin !== editorOrigin && /^https?:$/.test(url.protocol) && !/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(url.hostname)) {
      return "allow-scripts allow-same-origin allow-popups allow-forms";
    }
  } catch {
  }
  return "allow-scripts";
}
var BASE_CSS = `*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0}
body{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;text-rendering:optimizeLegibility}
[data-op-world]{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:16px;line-height:normal;color:#000}
[data-op-world] img,[data-op-world] svg,[data-op-world] video{display:block}`;

// vendor/openpaper-core/src/render/to-html.ts
function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function escapeAttr(s) {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}
function escapeStyleText(s) {
  return s.replace(/</g, "\\3c ");
}
function decorateSvgRoot(markup2, id, style) {
  const css = styleMapToCss(style);
  return markup2.replace(/^<svg\b([^>]*)>/i, (_m, attrs) => {
    let a = attrs.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/i, "");
    a = a.replace(/\sdata-op-id\s*=\s*("[^"]*"|'[^']*')/i, "");
    return `<svg${a} data-op-id="${escapeAttr(id)}"${css ? ` style="${escapeAttr(css)}"` : ""}>`;
  });
}
function runsHtml(runs) {
  return runs.map((r2) => {
    const css = styleMapToCss(r2.style);
    return css ? `<span style="${escapeAttr(css)}">${escapeHtml(r2.text)}</span>` : escapeHtml(r2.text);
  }).join("");
}
function renderNodeHtml(reader, node, ctx) {
  const parent = node.parentId ? reader.getNode(node.parentId) : void 0;
  const spec = renderSpec(node, parentKindOf(parent), ctx);
  const id = escapeAttr(node.id);
  if (spec.kind === "svg") return decorateSvgRoot(scopeSvgIds(spec.svg, `_${node.id}_`), node.id, spec.style);
  const css = styleMapToCss(spec.style);
  const styleAttr = css ? ` style="${escapeAttr(css)}"` : "";
  if (spec.kind === "text") return `<div data-op-id="${id}"${styleAttr}>${spec.runs ? runsHtml(spec.runs) : escapeHtml(spec.text ?? "")}</div>`;
  if (spec.kind === "shader") {
    const props = shaderRenderProps(shaderDef(node.component), node.props, { tokens: reader.getTokens(), resolveUrl: (u) => ctx.resolveUrl(u) });
    return `<div data-op-id="${id}"${styleAttr} data-op-shader="${escapeAttr(spec.shader)}" data-op-shader-props="${escapeAttr(JSON.stringify(props))}"></div>`;
  }
  if (spec.kind === "lottie") {
    return `<div data-op-id="${id}"${styleAttr} data-op-lottie="${escapeAttr(spec.attrs.src ?? "")}" data-op-lottie-loop="${spec.attrs.loop}"></div>`;
  }
  if (spec.kind === "embed") {
    const url = embedFrameUrl(reader.fileId, node);
    const frame = `<iframe src="${escapeAttr(url)}" sandbox="${embedSandbox(url, ctx.origin ?? "")}" style="${escapeAttr(styleMapToCss(EMBED_FRAME_STYLE))}"></iframe>`;
    return `<div data-op-id="${id}"${styleAttr}>${frame}</div>`;
  }
  if (spec.tag === "img") return `<img data-op-id="${id}"${styleAttr} src="${escapeAttr(spec.attrs.src ?? "")}" alt="">`;
  if (spec.tag === "video") return `<video data-op-id="${id}"${styleAttr} src="${escapeAttr(spec.attrs.src ?? "")}" muted playsinline preload="auto"></video>`;
  let inner = "";
  for (const childId of node.children) {
    const child = reader.getNode(childId);
    if (child) inner += renderNodeHtml(reader, child, ctx);
  }
  return `<div data-op-id="${id}"${styleAttr}>${inner}</div>`;
}
function renderDocumentHtml(reader, ctx, opts) {
  const vars = tokenVars(reader.getTokens());
  const varsCss = Object.entries(vars).map(([k4, v]) => `${k4}:${v};`).join("");
  let body = "";
  for (const id of opts.rootIds) {
    const node = reader.getNode(id);
    if (node) body += renderNodeHtml(reader, node, ctx);
  }
  const links = opts.fontCss.map((href) => `<link rel="stylesheet" href="${escapeAttr(href)}">`).join("");
  let scripts = body.includes("data-op-shader=") ? `<script src="${SHADER_RUNTIME_PATH}" defer></script>` : "";
  if (body.includes("data-op-lottie=")) scripts += `<script src="${LOTTIE_RUNTIME_PATH}" defer></script>`;
  return `<!doctype html><html><head><meta charset="utf-8">${links}${scripts}<style>${BASE_CSS}
html,body{background:${escapeStyleText(opts.background)};overflow:hidden}
[data-op-world]{position:absolute;left:0;top:0;transform:translate(${-opts.offsetX}px,${-opts.offsetY}px);${escapeStyleText(varsCss)}}
${keyframesCss(reader.getKeyframes())}
${opts.extraCss ?? ""}</style></head><body><div data-op-world>${body}</div></body></html>`;
}

// vendor/openpaper-core/src/html/dom.ts
var SKIPPED_TAGS = /* @__PURE__ */ new Set([
  "head",
  "style",
  "script",
  "link",
  "meta",
  "title",
  "template",
  "noscript",
  "base",
  "object",
  "embed"
]);
var BLOCK_TAGS = /* @__PURE__ */ new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "canvas",
  "dd",
  "details",
  "dialog",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "li",
  "main",
  "nav",
  "noscript",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "tfoot",
  "ul",
  "video",
  "body",
  "html",
  "menu",
  "search",
  "tbody",
  "thead",
  "tr",
  "td",
  "th",
  "caption",
  "legend",
  "center"
]);
var INLINE_TAGS = /* @__PURE__ */ new Set([
  "a",
  "abbr",
  "acronym",
  "b",
  "bdo",
  "big",
  "br",
  "button",
  "cite",
  "code",
  "dfn",
  "em",
  "i",
  "img",
  "input",
  "kbd",
  "label",
  "map",
  "object",
  "output",
  "q",
  "samp",
  "select",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "textarea",
  "time",
  "tt",
  "u",
  "var",
  "mark",
  "s",
  "del",
  "ins",
  "strike",
  "font",
  "data",
  "wbr"
]);
var NON_TEXT_INLINE = /* @__PURE__ */ new Set(["button", "canvas", "iframe", "img", "input", "object", "select", "svg", "textarea", "video", "x-embed", "x-lottie", "lottie-player", "dotlottie-player", "dotlottie-wc"]);
var LOTTIE_TAGS = /* @__PURE__ */ new Set(["x-lottie", "lottie-player", "dotlottie-player", "dotlottie-wc"]);
var DEFAULT_INLINE_BLOCK = /* @__PURE__ */ new Set(["span", "a", "strong", "em", "b", "i", "u", "label", "button", "input", "select", "textarea", "svg"]);
function stripComments(html) {
  return html.replace(/<!--[\s\S]*?-->/g, "");
}
function parseHtml(html) {
  return parseDocument(stripComments(html), {
    recognizeSelfClosing: true,
    lowerCaseTags: true,
    lowerCaseAttributeNames: false,
    decodeEntities: true
  });
}
function bodyContent(doc) {
  const body = findElement(doc.children, (el) => el.name === "body");
  if (body) return body.children;
  const htmlEl = doc.children.find((n) => n instanceof Element2 && n.name === "html");
  return htmlEl ? htmlEl.children : doc.children;
}
function findElement(nodes, pred) {
  for (const n of nodes) {
    if (!(n instanceof Element2)) continue;
    if (pred(n)) return n;
    if (n.name === "x-embed" || n.name === "template") continue;
    const inner = findElement(n.children, pred);
    if (inner) return inner;
  }
  return null;
}
function isElement(n) {
  return n instanceof Element2;
}
function isText2(n) {
  return n instanceof Text2;
}
function attr(el, name) {
  if (el.attribs[name] !== void 0) return el.attribs[name];
  const lower = name.toLowerCase();
  for (const [k4, v] of Object.entries(el.attribs)) if (k4.toLowerCase() === lower) return v;
  return void 0;
}
function hasAttr(el, name) {
  return attr(el, name) !== void 0;
}
function inlineStyle(el) {
  return parseInlineStyle(attr(el, "style"));
}

// node_modules/boolbase/dist/index.js
function trueFunc() {
  return true;
}
function falseFunc() {
  return false;
}

// node_modules/css-what/dist/types.js
var SelectorType;
(function(SelectorType2) {
  SelectorType2["Attribute"] = "attribute";
  SelectorType2["Pseudo"] = "pseudo";
  SelectorType2["PseudoElement"] = "pseudo-element";
  SelectorType2["Tag"] = "tag";
  SelectorType2["Universal"] = "universal";
  SelectorType2["Adjacent"] = "adjacent";
  SelectorType2["Child"] = "child";
  SelectorType2["Descendant"] = "descendant";
  SelectorType2["Parent"] = "parent";
  SelectorType2["Sibling"] = "sibling";
  SelectorType2["ColumnCombinator"] = "column-combinator";
})(SelectorType || (SelectorType = {}));
var AttributeAction;
(function(AttributeAction2) {
  AttributeAction2["Any"] = "any";
  AttributeAction2["Element"] = "element";
  AttributeAction2["End"] = "end";
  AttributeAction2["Equals"] = "equals";
  AttributeAction2["Exists"] = "exists";
  AttributeAction2["Hyphen"] = "hyphen";
  AttributeAction2["Not"] = "not";
  AttributeAction2["Start"] = "start";
})(AttributeAction || (AttributeAction = {}));

// node_modules/css-what/dist/parse.js
var reName = /^[^#\\{}@(]?(?:\\(?:[\da-f]{1,6}\s?|.)|[\w\u00B0-\uFFFF-])+/;
var reEscape = /\\([\da-f]{1,6}\s?|(\s)|.)/gi;
var CharCode;
(function(CharCode2) {
  CharCode2[CharCode2["LeftParenthesis"] = 40] = "LeftParenthesis";
  CharCode2[CharCode2["RightParenthesis"] = 41] = "RightParenthesis";
  CharCode2[CharCode2["LeftSquareBracket"] = 91] = "LeftSquareBracket";
  CharCode2[CharCode2["RightSquareBracket"] = 93] = "RightSquareBracket";
  CharCode2[CharCode2["Comma"] = 44] = "Comma";
  CharCode2[CharCode2["Period"] = 46] = "Period";
  CharCode2[CharCode2["Colon"] = 58] = "Colon";
  CharCode2[CharCode2["SingleQuote"] = 39] = "SingleQuote";
  CharCode2[CharCode2["DoubleQuote"] = 34] = "DoubleQuote";
  CharCode2[CharCode2["Plus"] = 43] = "Plus";
  CharCode2[CharCode2["Tilde"] = 126] = "Tilde";
  CharCode2[CharCode2["QuestionMark"] = 63] = "QuestionMark";
  CharCode2[CharCode2["ExclamationMark"] = 33] = "ExclamationMark";
  CharCode2[CharCode2["Slash"] = 47] = "Slash";
  CharCode2[CharCode2["Equal"] = 61] = "Equal";
  CharCode2[CharCode2["Dollar"] = 36] = "Dollar";
  CharCode2[CharCode2["Pipe"] = 124] = "Pipe";
  CharCode2[CharCode2["Circumflex"] = 94] = "Circumflex";
  CharCode2[CharCode2["Asterisk"] = 42] = "Asterisk";
  CharCode2[CharCode2["GreaterThan"] = 62] = "GreaterThan";
  CharCode2[CharCode2["LessThan"] = 60] = "LessThan";
  CharCode2[CharCode2["Hash"] = 35] = "Hash";
  CharCode2[CharCode2["LowerI"] = 105] = "LowerI";
  CharCode2[CharCode2["LowerS"] = 115] = "LowerS";
  CharCode2[CharCode2["BackSlash"] = 92] = "BackSlash";
  CharCode2[CharCode2["Space"] = 32] = "Space";
  CharCode2[CharCode2["Tab"] = 9] = "Tab";
  CharCode2[CharCode2["NewLine"] = 10] = "NewLine";
  CharCode2[CharCode2["FormFeed"] = 12] = "FormFeed";
  CharCode2[CharCode2["CarriageReturn"] = 13] = "CarriageReturn";
})(CharCode || (CharCode = {}));
var actionTypes = /* @__PURE__ */ new Map([
  [CharCode.Tilde, AttributeAction.Element],
  [CharCode.Circumflex, AttributeAction.Start],
  [CharCode.Dollar, AttributeAction.End],
  [CharCode.Asterisk, AttributeAction.Any],
  [CharCode.ExclamationMark, AttributeAction.Not],
  [CharCode.Pipe, AttributeAction.Hyphen]
]);
var unpackPseudos = /* @__PURE__ */ new Set([
  "has",
  "not",
  "matches",
  "is",
  "where",
  "host",
  "host-context"
]);
var pseudosToPseudoElements = /* @__PURE__ */ new Set([
  "before",
  "after",
  "first-line",
  "first-letter"
]);
function isTraversal(selector) {
  switch (selector.type) {
    case SelectorType.Adjacent:
    case SelectorType.Child:
    case SelectorType.Descendant:
    case SelectorType.Parent:
    case SelectorType.Sibling:
    case SelectorType.ColumnCombinator: {
      return true;
    }
    case SelectorType.Attribute:
    case SelectorType.Pseudo:
    case SelectorType.PseudoElement:
    case SelectorType.Tag:
    case SelectorType.Universal: {
      return false;
    }
  }
}
var stripQuotesFromPseudos = /* @__PURE__ */ new Set(["contains", "icontains"]);
function funescape(_, escaped, escapedWhitespace) {
  const codePoint = Number.parseInt(escaped, 16);
  if (Number.isNaN(codePoint) || escapedWhitespace) {
    return escaped;
  }
  if (codePoint === 0 || codePoint > 1114111) {
    return "\uFFFD";
  }
  return String.fromCodePoint(codePoint);
}
function unescapeCSS(cssString) {
  return cssString.replace(reEscape, funescape);
}
function isQuote(c2) {
  return c2 === CharCode.SingleQuote || c2 === CharCode.DoubleQuote;
}
function isWhitespace2(c2) {
  return (
    // eslint-disable-next-line unicorn/prefer-includes-over-repeated-comparisons -- hot-path parser predicate; `.includes()` allocates an array per call
    c2 === CharCode.Space || c2 === CharCode.Tab || c2 === CharCode.NewLine || c2 === CharCode.FormFeed || c2 === CharCode.CarriageReturn
  );
}
function parse2(selector) {
  const subselects2 = [];
  const endIndex = parseSelector(subselects2, selector, 0);
  if (endIndex < selector.length) {
    throw new Error(`Unmatched selector: ${selector.slice(endIndex)}`);
  }
  return subselects2;
}
function parseSelector(subselects2, selector, selectorIndex) {
  let tokens = [];
  function getName2(offset) {
    const match = selector.slice(selectorIndex + offset).match(reName);
    if (!match) {
      throw new Error(`Expected name, found ${selector.slice(selectorIndex)}`);
    }
    const [name] = match;
    selectorIndex += offset + name.length;
    return unescapeCSS(name);
  }
  function stripWhitespace(offset) {
    selectorIndex += offset;
    while (selectorIndex < selector.length && isWhitespace2(selector.charCodeAt(selectorIndex))) {
      selectorIndex++;
    }
  }
  function readValueWithParenthesis() {
    selectorIndex += 1;
    const start = selectorIndex;
    for (let counter = 1; selectorIndex < selector.length; selectorIndex++) {
      switch (selector.charCodeAt(selectorIndex)) {
        case CharCode.BackSlash: {
          selectorIndex += 1;
          break;
        }
        case CharCode.LeftParenthesis: {
          counter += 1;
          break;
        }
        case CharCode.RightParenthesis: {
          counter -= 1;
          if (counter === 0) {
            return unescapeCSS(selector.slice(start, selectorIndex++));
          }
          break;
        }
      }
    }
    throw new Error("Parenthesis not matched");
  }
  function ensureNotTraversal() {
    if (tokens.length > 0 && isTraversal(tokens[tokens.length - 1])) {
      throw new Error("Did not expect successive traversals.");
    }
  }
  function addTraversal(type) {
    if (tokens.length > 0 && tokens[tokens.length - 1].type === SelectorType.Descendant) {
      tokens[tokens.length - 1].type = type;
      return;
    }
    ensureNotTraversal();
    tokens.push({ type });
  }
  function addSpecialAttribute(name, action) {
    tokens.push({
      type: SelectorType.Attribute,
      name,
      action,
      value: getName2(1),
      namespace: null,
      ignoreCase: "quirks"
    });
  }
  function finalizeSubselector() {
    if (tokens.length > 0 && tokens[tokens.length - 1].type === SelectorType.Descendant) {
      tokens.pop();
    }
    if (tokens.length === 0) {
      throw new Error("Empty sub-selector");
    }
    subselects2.push(tokens);
  }
  stripWhitespace(0);
  if (selector.length === selectorIndex) {
    return selectorIndex;
  }
  const stack = [];
  loop: while (selectorIndex < selector.length) {
    const firstChar = selector.charCodeAt(selectorIndex);
    switch (firstChar) {
      // Whitespace
      case CharCode.Space:
      case CharCode.Tab:
      case CharCode.NewLine:
      case CharCode.FormFeed:
      case CharCode.CarriageReturn: {
        if (tokens.length === 0 || tokens[0].type !== SelectorType.Descendant) {
          ensureNotTraversal();
          tokens.push({ type: SelectorType.Descendant });
        }
        stripWhitespace(1);
        break;
      }
      // Traversals
      case CharCode.GreaterThan: {
        addTraversal(SelectorType.Child);
        stripWhitespace(1);
        break;
      }
      case CharCode.LessThan: {
        addTraversal(SelectorType.Parent);
        stripWhitespace(1);
        break;
      }
      case CharCode.Tilde: {
        addTraversal(SelectorType.Sibling);
        stripWhitespace(1);
        break;
      }
      case CharCode.Plus: {
        addTraversal(SelectorType.Adjacent);
        stripWhitespace(1);
        break;
      }
      // Special attribute selectors: .class, #id
      case CharCode.Period: {
        addSpecialAttribute("class", AttributeAction.Element);
        break;
      }
      case CharCode.Hash: {
        addSpecialAttribute("id", AttributeAction.Equals);
        break;
      }
      case CharCode.LeftSquareBracket: {
        stripWhitespace(1);
        let name;
        let namespace = null;
        if (selector.charCodeAt(selectorIndex) === CharCode.Pipe) {
          name = getName2(1);
        } else if (selector.startsWith("*|", selectorIndex)) {
          namespace = "*";
          name = getName2(2);
        } else {
          name = getName2(0);
          if (selector.charCodeAt(selectorIndex) === CharCode.Pipe && selector.charCodeAt(selectorIndex + 1) !== CharCode.Equal) {
            namespace = name;
            name = getName2(1);
          }
        }
        while (selector.charCodeAt(selectorIndex) === CharCode.Colon) {
          name += `:${getName2(1)}`;
        }
        stripWhitespace(0);
        let action = AttributeAction.Exists;
        const possibleAction = actionTypes.get(selector.charCodeAt(selectorIndex));
        if (possibleAction) {
          action = possibleAction;
          if (selector.charCodeAt(selectorIndex + 1) !== CharCode.Equal) {
            throw new Error("Expected `=`");
          }
          stripWhitespace(2);
        } else if (selector.charCodeAt(selectorIndex) === CharCode.Equal) {
          action = AttributeAction.Equals;
          stripWhitespace(1);
        }
        let value = "";
        let ignoreCase = null;
        if (action !== "exists") {
          if (isQuote(selector.charCodeAt(selectorIndex))) {
            const quote = selector.charCodeAt(selectorIndex);
            selectorIndex += 1;
            const sectionStart = selectorIndex;
            while (selectorIndex < selector.length && selector.charCodeAt(selectorIndex) !== quote) {
              selectorIndex += // Skip next character if it is escaped
              selector.charCodeAt(selectorIndex) === CharCode.BackSlash ? 2 : 1;
            }
            if (selector.charCodeAt(selectorIndex) !== quote) {
              throw new Error("Attribute value didn't end");
            }
            value = unescapeCSS(selector.slice(sectionStart, selectorIndex));
            selectorIndex += 1;
          } else {
            const valueStart = selectorIndex;
            while (selectorIndex < selector.length && !isWhitespace2(selector.charCodeAt(selectorIndex)) && selector.charCodeAt(selectorIndex) !== CharCode.RightSquareBracket) {
              selectorIndex += // Skip next character if it is escaped
              selector.charCodeAt(selectorIndex) === CharCode.BackSlash ? 2 : 1;
            }
            value = unescapeCSS(selector.slice(valueStart, selectorIndex));
          }
          stripWhitespace(0);
          switch (selector.charCodeAt(selectorIndex) | 32) {
            // If the forceIgnore flag is set (either `i` or `s`), use that value
            case CharCode.LowerI: {
              ignoreCase = true;
              stripWhitespace(1);
              break;
            }
            case CharCode.LowerS: {
              ignoreCase = false;
              stripWhitespace(1);
              break;
            }
          }
        }
        if (selector.charCodeAt(selectorIndex) !== CharCode.RightSquareBracket) {
          throw new Error("Attribute selector didn't terminate");
        }
        selectorIndex += 1;
        const attributeSelector = {
          type: SelectorType.Attribute,
          name,
          action,
          value,
          namespace,
          ignoreCase
        };
        tokens.push(attributeSelector);
        break;
      }
      case CharCode.Colon: {
        if (selector.charCodeAt(selectorIndex + 1) === CharCode.Colon) {
          tokens.push({
            type: SelectorType.PseudoElement,
            name: getName2(2).toLowerCase(),
            data: selector.charCodeAt(selectorIndex) === CharCode.LeftParenthesis ? readValueWithParenthesis() : null
          });
          break;
        }
        const name = getName2(1).toLowerCase();
        if (pseudosToPseudoElements.has(name)) {
          tokens.push({
            type: SelectorType.PseudoElement,
            name,
            data: null
          });
          break;
        }
        let data = null;
        if (selector.charCodeAt(selectorIndex) === CharCode.LeftParenthesis) {
          if (unpackPseudos.has(name)) {
            if (isQuote(selector.charCodeAt(selectorIndex + 1))) {
              throw new Error(`Pseudo-selector ${name} cannot be quoted`);
            }
            data = [];
            stripWhitespace(1);
            if (selectorIndex === selector.length) {
              throw new Error(`Missing closing parenthesis in :${name} (${selector})`);
            }
          } else {
            data = readValueWithParenthesis();
            if (stripQuotesFromPseudos.has(name)) {
              const quot = data.charCodeAt(0);
              if (quot === data.charCodeAt(data.length - 1) && isQuote(quot)) {
                data = data.slice(1, -1);
              }
            }
            data = unescapeCSS(data);
          }
        }
        tokens.push({ type: SelectorType.Pseudo, name, data });
        if (Array.isArray(data)) {
          stack.push({ subselects: subselects2, tokens, name });
          subselects2 = data;
          tokens = [];
        }
        break;
      }
      case CharCode.Comma: {
        finalizeSubselector();
        tokens = [];
        stripWhitespace(1);
        break;
      }
      default: {
        if (selector.startsWith("/*", selectorIndex)) {
          const endIndex = selector.indexOf("*/", selectorIndex + 2);
          if (endIndex === -1) {
            throw new Error("Comment was not terminated");
          }
          selectorIndex = endIndex + 2;
          if (tokens.length === 0) {
            stripWhitespace(0);
          }
          break;
        }
        let namespace = null;
        let name;
        if (firstChar === CharCode.Asterisk) {
          selectorIndex += 1;
          name = "*";
        } else if (firstChar === CharCode.Pipe) {
          name = "";
          if (selector.charCodeAt(selectorIndex + 1) === CharCode.Pipe) {
            addTraversal(SelectorType.ColumnCombinator);
            stripWhitespace(2);
            break;
          }
        } else if (reName.test(selector.slice(selectorIndex))) {
          name = getName2(0);
        } else if (stack.length > 0 && firstChar === CharCode.RightParenthesis) {
          finalizeSubselector();
          ({ subselects: subselects2, tokens } = stack[stack.length - 1]);
          stack.pop();
          selectorIndex += 1;
          break;
        } else {
          break loop;
        }
        if (selector.charCodeAt(selectorIndex) === CharCode.Pipe && selector.charCodeAt(selectorIndex + 1) !== CharCode.Pipe) {
          namespace = name;
          if (selector.charCodeAt(selectorIndex + 1) === CharCode.Asterisk) {
            name = "*";
            selectorIndex += 2;
          } else {
            name = getName2(1);
          }
        }
        tokens.push(name === "*" ? { type: SelectorType.Universal, namespace } : { type: SelectorType.Tag, name, namespace });
      }
    }
  }
  finalizeSubselector();
  if (stack.length > 0) {
    throw new Error(`Missing closing parenthesis in :${stack[stack.length - 1].name} (${selector})`);
  }
  return selectorIndex;
}

// node_modules/css-what/dist/stringify.js
var attribValueChars = ["\\", '"'];
var pseudoValueChars = [...attribValueChars, "(", ")"];
var charsToEscapeInAttributeValue = new Set(attribValueChars.map((c2) => c2.charCodeAt(0)));
var charsToEscapeInPseudoValue = new Set(pseudoValueChars.map((c2) => c2.charCodeAt(0)));
var charsToEscapeInName = new Set([
  ...pseudoValueChars,
  "~",
  "^",
  "$",
  "*",
  "+",
  "!",
  "|",
  ":",
  "[",
  "]",
  " ",
  ".",
  "%",
  "'",
  "#",
  ">",
  "<",
  "/",
  ",",
  ";",
  "=",
  "&",
  "?",
  "@",
  "`",
  "{",
  "}"
].map((c2) => c2.charCodeAt(0)));
var pseudosWithNumericArguments = /* @__PURE__ */ new Set([
  "nth-child",
  "nth-last-child",
  "nth-of-type",
  "nth-last-of-type"
]);
function stringify(selector) {
  let result = "";
  const stack = [{ selector, group: 0, index: 0 }];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    const tokens = frame.selector[frame.group];
    if (frame.group === frame.selector.length) {
      stack.pop();
      if (stack.length > 0) {
        result += ")";
      }
    } else if (frame.index === tokens.length) {
      frame.index = 0;
      if (++frame.group < frame.selector.length) {
        result += ", ";
      }
    } else {
      const token = tokens[frame.index];
      result += stringifyToken(token, frame.index, tokens);
      if (token.type === SelectorType.Pseudo && Array.isArray(token.data)) {
        stack.push({ selector: token.data, group: 0, index: 0 });
      }
      frame.index++;
    }
  }
  return result;
}
function stringifyToken(token, index, array) {
  switch (token.type) {
    // Simple types
    case SelectorType.Child: {
      return index === 0 ? "> " : " > ";
    }
    case SelectorType.Parent: {
      return index === 0 ? "< " : " < ";
    }
    case SelectorType.Sibling: {
      return index === 0 ? "~ " : " ~ ";
    }
    case SelectorType.Adjacent: {
      return index === 0 ? "+ " : " + ";
    }
    case SelectorType.Descendant: {
      return " ";
    }
    case SelectorType.ColumnCombinator: {
      return index === 0 ? "|| " : " || ";
    }
    case SelectorType.Universal: {
      return token.namespace === "*" && index + 1 < array.length && "name" in array[index + 1] ? "" : `${getNamespace(token.namespace)}*`;
    }
    case SelectorType.Tag: {
      return getNamespacedName(token);
    }
    case SelectorType.PseudoElement: {
      return `::${escapeName(token.name, charsToEscapeInName)}${token.data === null ? "" : `(${escapeName(token.data, charsToEscapeInPseudoValue)})`}`;
    }
    case SelectorType.Pseudo: {
      return `:${escapeName(token.name, charsToEscapeInName)}${token.data === null ? "" : typeof token.data === "string" ? `(${escapeName(token.data, charsToEscapeInPseudoValue, !pseudosWithNumericArguments.has(token.name))})` : "("}`;
    }
    case SelectorType.Attribute: {
      if (token.name === "id" && token.action === AttributeAction.Equals && token.ignoreCase === "quirks" && !token.namespace) {
        return `#${escapeName(token.value, charsToEscapeInName)}`;
      }
      if (token.name === "class" && token.action === AttributeAction.Element && token.ignoreCase === "quirks" && !token.namespace) {
        return `.${escapeName(token.value, charsToEscapeInName)}`;
      }
      const name = getNamespacedName(token);
      if (token.action === AttributeAction.Exists) {
        return `[${name}]`;
      }
      return `[${name}${getActionValue(token.action)}="${escapeName(token.value, charsToEscapeInAttributeValue)}"${token.ignoreCase === null ? "" : token.ignoreCase ? " i" : " s"}]`;
    }
  }
}
function getActionValue(action) {
  switch (action) {
    case AttributeAction.Equals: {
      return "";
    }
    case AttributeAction.Element: {
      return "~";
    }
    case AttributeAction.Start: {
      return "^";
    }
    case AttributeAction.End: {
      return "$";
    }
    case AttributeAction.Any: {
      return "*";
    }
    case AttributeAction.Not: {
      return "!";
    }
    case AttributeAction.Hyphen: {
      return "|";
    }
    default: {
      throw new Error("Shouldn't be here");
    }
  }
}
function getNamespacedName(token) {
  return `${getNamespace(token.namespace)}${escapeName(token.name, charsToEscapeInName)}`;
}
function getNamespace(namespace) {
  return namespace === null ? "" : `${namespace === "*" ? "*" : escapeName(namespace, charsToEscapeInName)}|`;
}
function escapeName(name, charsToEscape, shouldEscapeLeadingDigits = true) {
  let lastIndex = 0;
  let escapedName = "";
  for (let index = 0; index < name.length; index++) {
    const code = name.charCodeAt(index);
    const isDigit = code >= 48 && code <= 57;
    const isNeedsHex = code <= 31 || code === 127 || shouldEscapeLeadingDigits && (isDigit && (index === 0 || index === 1 && name.charCodeAt(0) === 45) || index === 0 && code === 45 && name.length === 1);
    const escaped = isNeedsHex ? `\\${code === 0 ? "fffd" : code.toString(16)} ` : charsToEscape.has(code) ? `\\${name.charAt(index)}` : void 0;
    if (escaped !== void 0) {
      escapedName += name.slice(lastIndex, index) + escaped;
      lastIndex = index + 1;
    }
  }
  return escapedName.length > 0 ? escapedName + name.slice(lastIndex) : name;
}

// node_modules/css-select/dist/attributes.js
var reChars = /[-[\]{}()*+?.,\\^$|#\s]/g;
var whitespaceRe = /\s/;
function escapeRegex(value) {
  return value.replace(reChars, "\\$&");
}
var caseInsensitiveAttributes = /* @__PURE__ */ new Set([
  "accept",
  "accept-charset",
  "align",
  "alink",
  "axis",
  "bgcolor",
  "charset",
  "checked",
  "clear",
  "codetype",
  "color",
  "compact",
  "declare",
  "defer",
  "dir",
  "direction",
  "disabled",
  "enctype",
  "face",
  "frame",
  "hreflang",
  "http-equiv",
  "lang",
  "language",
  "link",
  "media",
  "method",
  "multiple",
  "nohref",
  "noresize",
  "noshade",
  "nowrap",
  "readonly",
  "rel",
  "rev",
  "rules",
  "scope",
  "scrolling",
  "selected",
  "shape",
  "target",
  "text",
  "type",
  "valign",
  "valuetype",
  "vlink"
]);
function shouldIgnoreCase(selector, options) {
  return typeof selector.ignoreCase === "boolean" ? selector.ignoreCase : selector.ignoreCase === "quirks" ? !!options.quirksMode : !options.xmlMode && caseInsensitiveAttributes.has(selector.name);
}
var attributeRules = {
  equals(next, data, options) {
    const { adapter } = options;
    const { name } = data;
    let { value } = data;
    if (shouldIgnoreCase(data, options)) {
      value = value.toLowerCase();
      return (element) => {
        const attribute = adapter.getAttributeValue(element, name);
        return attribute != null && attribute.length === value.length && attribute.toLowerCase() === value && next(element);
      };
    }
    return (element) => adapter.getAttributeValue(element, name) === value && next(element);
  },
  hyphen(next, data, options) {
    const { adapter } = options;
    const { name } = data;
    let { value } = data;
    const { length } = value;
    if (shouldIgnoreCase(data, options)) {
      value = value.toLowerCase();
      return function hyphenIC(element) {
        const attribute = adapter.getAttributeValue(element, name);
        return attribute != null && (attribute.length === length || attribute.charAt(length) === "-") && attribute.substr(0, length).toLowerCase() === value && next(element);
      };
    }
    return function hyphen(element) {
      const attribute = adapter.getAttributeValue(element, name);
      return attribute != null && (attribute.length === length || attribute.charAt(length) === "-") && attribute.substr(0, length) === value && next(element);
    };
  },
  element(next, data, options) {
    const { adapter } = options;
    const { name, value } = data;
    if (whitespaceRe.test(value)) {
      return falseFunc;
    }
    const regex = new RegExp(`(?:^|\\s)${escapeRegex(value)}(?:$|\\s)`, shouldIgnoreCase(data, options) ? "i" : "");
    return function element(node) {
      const attribute = adapter.getAttributeValue(node, name);
      return attribute != null && attribute.length >= value.length && regex.test(attribute) && next(node);
    };
  },
  exists(next, { name }, { adapter }) {
    return (element) => adapter.hasAttrib(element, name) && next(element);
  },
  start(next, data, options) {
    const { adapter } = options;
    const { name } = data;
    let { value } = data;
    const { length } = value;
    if (length === 0) {
      return falseFunc;
    }
    if (shouldIgnoreCase(data, options)) {
      value = value.toLowerCase();
      return (element) => {
        const attribute = adapter.getAttributeValue(element, name);
        return attribute != null && attribute.length >= length && attribute.substr(0, length).toLowerCase() === value && next(element);
      };
    }
    return (element) => !!adapter.getAttributeValue(element, name)?.startsWith(value) && next(element);
  },
  end(next, data, options) {
    const { adapter } = options;
    const { name } = data;
    let { value } = data;
    const length = -value.length;
    if (length === 0) {
      return falseFunc;
    }
    if (shouldIgnoreCase(data, options)) {
      value = value.toLowerCase();
      return (element) => adapter.getAttributeValue(element, name)?.substr(length).toLowerCase() === value && next(element);
    }
    return (element) => !!adapter.getAttributeValue(element, name)?.endsWith(value) && next(element);
  },
  any(next, data, options) {
    const { adapter } = options;
    const { name, value } = data;
    if (value === "") {
      return falseFunc;
    }
    if (shouldIgnoreCase(data, options)) {
      const regex = new RegExp(escapeRegex(value), "i");
      return function anyIC(element) {
        const attribute = adapter.getAttributeValue(element, name);
        return attribute != null && attribute.length >= value.length && regex.test(attribute) && next(element);
      };
    }
    return (element) => !!adapter.getAttributeValue(element, name)?.includes(value) && next(element);
  },
  not(next, data, options) {
    const { adapter } = options;
    const { name } = data;
    let { value } = data;
    if (value === "") {
      return (element) => !!adapter.getAttributeValue(element, name) && next(element);
    }
    if (shouldIgnoreCase(data, options)) {
      value = value.toLowerCase();
      return (element) => {
        const attribute = adapter.getAttributeValue(element, name);
        return (attribute == null || attribute.length !== value.length || attribute.toLowerCase() !== value) && next(element);
      };
    }
    return (element) => adapter.getAttributeValue(element, name) !== value && next(element);
  }
};

// node_modules/css-select/dist/helpers/querying.js
function findAll2(query, nodes, options) {
  const { adapter, xmlMode = false } = options;
  const result = [];
  const nodeStack = [nodes];
  const indexStack = [0];
  for (; ; ) {
    if (indexStack[0] >= nodeStack[0].length) {
      if (nodeStack.length === 1) {
        return result;
      }
      nodeStack.shift();
      indexStack.shift();
      continue;
    }
    const element = nodeStack[0][indexStack[0]++];
    if (!adapter.isTag(element)) {
      continue;
    }
    if (query(element)) {
      result.push(element);
    }
    if (xmlMode || adapter.getName(element) !== "template") {
      const children = adapter.getChildren(element);
      if (children.length > 0) {
        nodeStack.unshift(children);
        indexStack.unshift(0);
      }
    }
  }
}
function findOne2(query, nodes, options) {
  const { adapter, xmlMode = false } = options;
  const nodeStack = [nodes];
  const indexStack = [0];
  for (; ; ) {
    if (indexStack[0] >= nodeStack[0].length) {
      if (nodeStack.length === 1) {
        return null;
      }
      nodeStack.shift();
      indexStack.shift();
      continue;
    }
    const element = nodeStack[0][indexStack[0]++];
    if (!adapter.isTag(element)) {
      continue;
    }
    if (query(element)) {
      return element;
    }
    if (xmlMode || adapter.getName(element) !== "template") {
      const children = adapter.getChildren(element);
      if (children.length > 0) {
        nodeStack.unshift(children);
        indexStack.unshift(0);
      }
    }
  }
}
function getNextSiblings(element, adapter) {
  const siblings = adapter.getSiblings(element);
  if (siblings.length <= 1) {
    return [];
  }
  const elementIndex = siblings.indexOf(element);
  if (elementIndex === -1 || elementIndex === siblings.length - 1) {
    return [];
  }
  return siblings.slice(elementIndex + 1).filter(adapter.isTag);
}
function getElementParent(node, adapter) {
  const parent = adapter.getParent(node);
  return parent != null && adapter.isTag(parent) ? parent : null;
}

// node_modules/css-select/dist/pseudo-selectors/aliases.js
var textControl = "input:is([type=text i],[type=search i],[type=url i],[type=tel i],[type=email i],[type=password i],[type=date i],[type=month i],[type=week i],[type=time i],[type=datetime-local i],[type=number i])";
var aliases = {
  // Links
  "any-link": ":is(a, area, link)[href]",
  link: ":any-link:not(:visited)",
  // Forms
  // https://html.spec.whatwg.org/multipage/scripting.html#disabled-elements
  disabled: `:is(
        :is(button, input, select, textarea, optgroup, option)[disabled],
        optgroup[disabled] > option,
        fieldset[disabled]:not(fieldset[disabled] legend:first-of-type *)
    )`,
  enabled: ":is(button, input, select, textarea, optgroup, option, fieldset):not(:disabled)",
  checked: ":is(:is(input[type=radio], input[type=checkbox])[checked], :selected)",
  required: ":is(input, select, textarea)[required]",
  optional: ":is(input, select, textarea):not([required])",
  "read-only": `[readonly]:is(textarea, ${textControl})`,
  "read-write": `:not([readonly]):is(textarea, ${textControl})`,
  // JQuery extensions
  /**
   * `:selected` matches option elements that have the `selected` attribute,
   * or are the first option element in a select element that does not have
   * the `multiple` attribute and does not have any option elements with the
   * `selected` attribute.
   * @see https://html.spec.whatwg.org/multipage/form-elements.html#concept-option-selectedness
   */
  selected: "option:is([selected], select:not([multiple]):not(:has(> option[selected])) > :first-of-type)",
  checkbox: "[type=checkbox]",
  file: "[type=file]",
  password: "[type=password]",
  radio: "[type=radio]",
  reset: "[type=reset]",
  image: "[type=image]",
  submit: "[type=submit]",
  parent: ":not(:empty)",
  header: ":is(h1, h2, h3, h4, h5, h6)",
  button: ":is(button, input[type=button])",
  input: ":is(input, textarea, select, button)",
  text: "input:is(:not([type!='']), [type=text])"
};

// node_modules/nth-check/dist/compile.js
function compile(parsed) {
  const a = parsed[0];
  const b = parsed[1] - 1;
  if (b < 0 && a <= 0)
    return falseFunc;
  if (a === -1)
    return (index) => index <= b;
  if (a === 0)
    return (index) => index === b;
  if (a === 1)
    return b < 0 ? trueFunc : (index) => index >= b;
  const absA = Math.abs(a);
  const bModulo = (b % absA + absA) % absA;
  return a > 1 ? (index) => index >= b && index % absA === bModulo : (index) => index <= b && index % absA === bModulo;
}

// node_modules/nth-check/dist/parse.js
var whitespace = /* @__PURE__ */ new Set([9, 10, 12, 13, 32]);
var ZERO = "0".charCodeAt(0);
var NINE = "9".charCodeAt(0);
function parse3(formula) {
  formula = formula.trim().toLowerCase();
  switch (formula) {
    case "even": {
      return [2, 0];
    }
    case "odd": {
      return [2, 1];
    }
  }
  let index = 0;
  let a = 0;
  let sign = readSign();
  let number = readNumber();
  if (index < formula.length && formula.charAt(index) === "n") {
    index++;
    a = sign * (number ?? 1);
    skipWhitespace();
    if (index < formula.length) {
      sign = readSign();
      skipWhitespace();
      number = readNumber();
    } else {
      sign = number = 0;
    }
  }
  if (number === null || index < formula.length) {
    throw new Error(`n-th rule couldn't be parsed ('${formula}')`);
  }
  return [a, sign * number];
  function readSign() {
    switch (formula.charAt(index)) {
      case "-": {
        index++;
        return -1;
      }
      case "+": {
        index++;
        break;
      }
    }
    return 1;
  }
  function readNumber() {
    const start = index;
    let value = 0;
    while (index < formula.length && formula.charCodeAt(index) >= ZERO && formula.charCodeAt(index) <= NINE) {
      value = value * 10 + (formula.charCodeAt(index) - ZERO);
      index++;
    }
    return index === start ? null : value;
  }
  function skipWhitespace() {
    while (index < formula.length && whitespace.has(formula.charCodeAt(index))) {
      index++;
    }
  }
}

// node_modules/nth-check/dist/index.js
function nthCheck(formula) {
  return compile(parse3(formula));
}

// node_modules/css-select/dist/helpers/cache.js
function cacheParentResults(next, { adapter, cacheResults }, matches) {
  if (cacheResults === false || typeof WeakMap === "undefined") {
    return (element) => next(element) && matches(element);
  }
  const resultCache = /* @__PURE__ */ new WeakMap();
  function addResultToCache(element) {
    const result = matches(element);
    resultCache.set(element, result);
    return result;
  }
  return function cachedMatcher(element) {
    if (!next(element)) {
      return false;
    }
    if (resultCache.has(element)) {
      return resultCache.get(element) ?? false;
    }
    let node = element;
    do {
      const parent = getElementParent(node, adapter);
      if (parent === null) {
        return addResultToCache(element);
      }
      node = parent;
    } while (!resultCache.has(node));
    return resultCache.get(node) ? addResultToCache(element) : false;
  };
}

// node_modules/css-select/dist/helpers/options.js
function copyOptions(options) {
  const { context: _, rootFunc: __, ...copied } = options;
  return copied;
}

// node_modules/css-select/dist/pseudo-selectors/filters.js
function extendedFilter(tag, range) {
  if (range[0] !== "*" && range[0] !== tag[0])
    return false;
  let tagIndex = 1;
  for (let rangeIndex = 1; rangeIndex < range.length; rangeIndex++) {
    if (range[rangeIndex] === "*")
      continue;
    while (tagIndex < tag.length && tag[tagIndex] !== range[rangeIndex]) {
      if (tag[tagIndex++].length <= 1)
        return false;
    }
    if (tagIndex >= tag.length)
      return false;
    tagIndex++;
  }
  return true;
}
var nthOfRegex = /^(.+?)\s+of\s+(.+)$/is;
function compileNth(reverse, ofType) {
  return function nth(next, rule, options, context, compileToken2) {
    const { adapter, equals } = options;
    const ofMatch = ofType ? null : rule.match(nthOfRegex);
    const nthCheck2 = nthCheck(ofMatch ? ofMatch[1].trim() : rule);
    if (nthCheck2 === falseFunc)
      return falseFunc;
    const ofSelector = ofMatch && compileToken2 ? compileToken2(parse2(ofMatch[2].trim()), copyOptions(options), context) : void 0;
    if (ofSelector === falseFunc)
      return falseFunc;
    if (nthCheck2 === trueFunc && !ofSelector) {
      return (element) => getElementParent(element, adapter) !== null && next(element);
    }
    const shouldCount = ofSelector ? (_element, sibling) => ofSelector(sibling) : ofType ? (element, sibling) => adapter.getName(sibling) === adapter.getName(element) : trueFunc;
    if (reverse) {
      return function nthLast(element) {
        if (ofSelector && !ofSelector(element))
          return false;
        const siblings = adapter.getSiblings(element);
        let pos = 0;
        for (let index = siblings.length - 1; index >= 0; index--) {
          const sibling = siblings[index];
          if (equals(element, sibling))
            break;
          if (adapter.isTag(sibling) && shouldCount(element, sibling))
            pos++;
        }
        return nthCheck2(pos) && next(element);
      };
    }
    return function nth2(element) {
      if (ofSelector && !ofSelector(element))
        return false;
      const siblings = adapter.getSiblings(element);
      let pos = 0;
      for (const sibling of siblings) {
        if (equals(element, sibling))
          break;
        if (adapter.isTag(sibling) && shouldCount(element, sibling))
          pos++;
      }
      return nthCheck2(pos) && next(element);
    };
  };
}
var filters = {
  contains(next, text2, options) {
    const { getText: getText2 } = options.adapter;
    return cacheParentResults(next, options, (element) => getText2(element).includes(text2));
  },
  icontains(next, text2, options) {
    const itext = text2.toLowerCase();
    const { getText: getText2 } = options.adapter;
    return cacheParentResults(next, options, (element) => getText2(element).toLowerCase().includes(itext));
  },
  // Location specific methods
  "nth-child": compileNth(false, false),
  "nth-last-child": compileNth(true, false),
  "nth-of-type": compileNth(false, true),
  "nth-last-of-type": compileNth(true, true),
  // TODO determine the actual root element
  root(next, _rule, { adapter }) {
    return (element) => getElementParent(element, adapter) === null && next(element);
  },
  scope(next, rule, options, context) {
    const { equals } = options;
    if (!context || context.length === 0) {
      return filters["root"](next, rule, options);
    }
    if (context.length === 1) {
      return (element) => equals(context[0], element) && next(element);
    }
    return (element) => context.includes(element) && next(element);
  },
  lang(next, code, { adapter }) {
    const ranges = code.split(",").map((r2) => r2.trim()).filter((r2) => r2.length > 0).map((r2) => r2.replace(/^['"]|['"]$/g, "").toLowerCase().split("-"));
    return function lang(element) {
      let node = element;
      while (node != null) {
        const value = adapter.getAttributeValue(node, "xml:lang") ?? adapter.getAttributeValue(node, "lang");
        if (value != null) {
          if (!value) {
            return ranges.some((r2) => r2[0] === "") && next(element);
          }
          const tag = value.toLowerCase().split("-");
          return ranges.some((r2) => extendedFilter(tag, r2)) && next(element);
        }
        const parent = adapter.getParent(node);
        node = parent != null && adapter.isTag(parent) ? parent : null;
      }
      return ranges.some((r2) => r2[0] === "") && next(element);
    };
  },
  hover: dynamicStatePseudo("isHovered"),
  visited: dynamicStatePseudo("isVisited"),
  active: dynamicStatePseudo("isActive")
};
function dynamicStatePseudo(name) {
  return function dynamicPseudo(next, _rule, { adapter }) {
    const filterFunction = adapter[name];
    if (typeof filterFunction !== "function") {
      return falseFunc;
    }
    return function active(element) {
      return filterFunction(element) && next(element);
    };
  };
}

// node_modules/css-select/dist/pseudo-selectors/pseudos.js
var isDocumentWhiteSpace = /^[ \t\r\n]*$/;
var pseudos = {
  empty(element, { adapter }) {
    const children = adapter.getChildren(element);
    return (
      // First, make sure the tag does not have any element children.
      children.every((element2) => !adapter.isTag(element2)) && // Then, check that the text content is only whitespace.
      children.every((element2) => (
        // FIXME: `getText` call is potentially expensive.
        isDocumentWhiteSpace.test(adapter.getText(element2))
      ))
    );
  },
  "first-child"(element, { adapter, equals }) {
    if (adapter.prevElementSibling) {
      return adapter.prevElementSibling(element) == null;
    }
    const firstChild = adapter.getSiblings(element).find((sibling) => adapter.isTag(sibling));
    return firstChild != null && equals(element, firstChild);
  },
  "last-child"(element, { adapter, equals }) {
    const siblings = adapter.getSiblings(element);
    for (let index = siblings.length - 1; index >= 0; index--) {
      if (equals(element, siblings[index])) {
        return true;
      }
      if (adapter.isTag(siblings[index])) {
        break;
      }
    }
    return false;
  },
  "first-of-type"(element, { adapter, equals }) {
    const siblings = adapter.getSiblings(element);
    const elementName = adapter.getName(element);
    for (const currentSibling of siblings) {
      if (equals(element, currentSibling)) {
        return true;
      }
      if (adapter.isTag(currentSibling) && adapter.getName(currentSibling) === elementName) {
        break;
      }
    }
    return false;
  },
  "last-of-type"(element, { adapter, equals }) {
    const siblings = adapter.getSiblings(element);
    const elementName = adapter.getName(element);
    for (let index = siblings.length - 1; index >= 0; index--) {
      const currentSibling = siblings[index];
      if (equals(element, currentSibling)) {
        return true;
      }
      if (adapter.isTag(currentSibling) && adapter.getName(currentSibling) === elementName) {
        break;
      }
    }
    return false;
  },
  "only-of-type"(element, { adapter, equals }) {
    const elementName = adapter.getName(element);
    return adapter.getSiblings(element).every((sibling) => equals(element, sibling) || !adapter.isTag(sibling) || adapter.getName(sibling) !== elementName);
  },
  "only-child"(element, { adapter, equals }) {
    return adapter.getSiblings(element).every((sibling) => equals(element, sibling) || !adapter.isTag(sibling));
  }
};
function verifyPseudoArguments(pseudoClassCondition, name, subselect, argumentIndex) {
  if (subselect === null) {
    if (pseudoClassCondition.length > argumentIndex) {
      throw new Error(`Pseudo-class :${name} requires an argument`);
    }
  } else if (pseudoClassCondition.length === argumentIndex) {
    throw new Error(`Pseudo-class :${name} doesn't have any arguments`);
  }
}

// node_modules/css-select/dist/helpers/selectors.js
function isTraversal2(token) {
  return token.type === "_flexibleDescendant" || isTraversal(token);
}
function sortRules(array) {
  const ratings = array.map(getQuality);
  for (let index = 1; index < array.length; index++) {
    const procNew = ratings[index];
    if (procNew < 0) {
      continue;
    }
    for (let currentIndex = index; currentIndex > 0 && procNew < ratings[currentIndex - 1]; currentIndex--) {
      const token = array[currentIndex];
      array[currentIndex] = array[currentIndex - 1];
      array[currentIndex - 1] = token;
      ratings[currentIndex] = ratings[currentIndex - 1];
      ratings[currentIndex - 1] = procNew;
    }
  }
}
function getAttributeQuality(token) {
  switch (token.action) {
    case AttributeAction.Exists: {
      return 10;
    }
    case AttributeAction.Equals: {
      return token.name === "id" ? 9 : 8;
    }
    case AttributeAction.Not: {
      return 7;
    }
    case AttributeAction.Start: {
      return 6;
    }
    case AttributeAction.End: {
      return 6;
    }
    case AttributeAction.Any: {
      return 5;
    }
    case AttributeAction.Hyphen: {
      return 4;
    }
    case AttributeAction.Element: {
      return 3;
    }
  }
}
function getQuality(token) {
  switch (token.type) {
    case SelectorType.Universal: {
      return 50;
    }
    case SelectorType.Tag: {
      return 30;
    }
    case SelectorType.Attribute: {
      return Math.floor(getAttributeQuality(token) / // `ignoreCase` adds some overhead, half the result if applicable.
      (token.ignoreCase ? 2 : 1));
    }
    case SelectorType.Pseudo: {
      return token.data ? token.name === "has" || token.name === "contains" || token.name === "icontains" ? (
        // Expensive in any case — run as late as possible.
        0
      ) : Array.isArray(token.data) ? (
        // Eg. `:is`, `:not`
        Math.max(
          // If we have traversals, try to avoid executing this selector
          0,
          Math.min(...token.data.map((d) => Math.min(...d.map(getQuality))))
        )
      ) : 2 : 3;
    }
    default: {
      return -1;
    }
  }
}
function includesScopePseudo(t) {
  return t.type === SelectorType.Pseudo && (t.name === "scope" || Array.isArray(t.data) && t.data.some((data) => data.some(includesScopePseudo)));
}

// node_modules/css-select/dist/pseudo-selectors/subselects.js
var PLACEHOLDER_ELEMENT = {};
function hasDependsOnCurrentElement(selector) {
  return selector.some((sel) => sel.length > 0 && (isTraversal2(sel[0]) || sel.some(includesScopePseudo)));
}
var is = (next, token, options, context, compileToken2) => {
  const compiledToken = compileToken2(token, copyOptions(options), context);
  return compiledToken === trueFunc ? next : compiledToken === falseFunc ? falseFunc : (element) => compiledToken(element) && next(element);
};
var subselects = {
  is,
  /**
   * `:matches` and `:where` are aliases for `:is`.
   */
  matches: is,
  where: is,
  not(next, token, options, context, compileToken2) {
    const compiledToken = compileToken2(token, copyOptions(options), context);
    return compiledToken === falseFunc ? next : compiledToken === trueFunc ? falseFunc : (element) => !compiledToken(element) && next(element);
  },
  has(next, subselect, options, _context, compileToken2) {
    const { adapter } = options;
    const copiedOptions = copyOptions(options);
    copiedOptions.relativeSelector = true;
    const context = subselect.some((s) => s.some(isTraversal2)) ? (
      // Used as a placeholder. Will be replaced with the actual element.
      [PLACEHOLDER_ELEMENT]
    ) : void 0;
    const skipCache = hasDependsOnCurrentElement(subselect);
    const compiled = compileToken2(subselect, copiedOptions, context);
    if (compiled === falseFunc) {
      return falseFunc;
    }
    if (context && compiled !== trueFunc) {
      return skipCache ? (element) => {
        if (!next(element)) {
          return false;
        }
        context[0] = element;
        const childs = adapter.getChildren(element);
        return findOne2(compiled, compiled.shouldTestNextSiblings ? [
          ...childs,
          ...getNextSiblings(element, adapter)
        ] : childs, options) !== null;
      } : cacheParentResults(next, options, (element) => {
        context[0] = element;
        return findOne2(compiled, adapter.getChildren(element), options) !== null;
      });
    }
    const hasOne = (element) => findOne2(compiled, adapter.getChildren(element), options) !== null;
    return skipCache ? (element) => next(element) && hasOne(element) : cacheParentResults(next, options, hasOne);
  }
};

// node_modules/css-select/dist/pseudo-selectors/index.js
function compilePseudoSelector(next, selector, options, context, compileToken2) {
  const { name, data } = selector;
  if (Array.isArray(data)) {
    if (!(name in subselects)) {
      throw new Error(`Unknown pseudo-class :${name}(${data})`);
    }
    return subselects[name](next, data, options, context, compileToken2);
  }
  const userPseudo = options.pseudos?.[name];
  const stringPseudo = typeof userPseudo === "string" ? userPseudo : aliases[name];
  if (typeof stringPseudo === "string") {
    if (data != null) {
      throw new Error(`Pseudo ${name} doesn't have any arguments`);
    }
    const alias = parse2(stringPseudo);
    return subselects["is"](next, alias, options, context, compileToken2);
  }
  if (typeof userPseudo === "function") {
    verifyPseudoArguments(userPseudo, name, data, 1);
    return (element) => userPseudo(element, data) && next(element);
  }
  if (name in filters) {
    return filters[name](next, data, options, context, compileToken2);
  }
  if (name in pseudos) {
    const pseudo = pseudos[name];
    verifyPseudoArguments(pseudo, name, data, 2);
    return (element) => pseudo(element, options, data) && next(element);
  }
  throw new Error(`Unknown pseudo-class :${name}`);
}

// node_modules/css-select/dist/general.js
function compileGeneralSelector(next, selector, options, context, compileToken2, hasExpensiveSubselector) {
  const { adapter, equals, cacheResults } = options;
  switch (selector.type) {
    case SelectorType.PseudoElement: {
      throw new Error("Pseudo-elements are not supported by css-select");
    }
    case SelectorType.ColumnCombinator: {
      throw new Error("Column combinators are not yet supported by css-select");
    }
    case SelectorType.Attribute: {
      if (selector.namespace != null) {
        throw new Error("Namespaced attributes are not yet supported by css-select");
      }
      if (!options.xmlMode || options.lowerCaseAttributeNames) {
        selector.name = selector.name.toLowerCase();
      }
      return attributeRules[selector.action](next, selector, options);
    }
    case SelectorType.Pseudo: {
      return compilePseudoSelector(next, selector, options, context, compileToken2);
    }
    // Tags
    case SelectorType.Tag: {
      if (selector.namespace != null) {
        throw new Error("Namespaced tag names are not yet supported by css-select");
      }
      let { name } = selector;
      if (!options.xmlMode || options.lowerCaseTags) {
        name = name.toLowerCase();
      }
      return function tag(element) {
        return adapter.getName(element) === name && next(element);
      };
    }
    // Traversal
    case SelectorType.Descendant: {
      if (!hasExpensiveSubselector || cacheResults === false || typeof WeakMap === "undefined") {
        return function descendant(element) {
          let current = element;
          while (current = getElementParent(current, adapter)) {
            if (next(current)) {
              return true;
            }
          }
          return false;
        };
      }
      const resultCache = /* @__PURE__ */ new WeakMap();
      return function cachedDescendant(element) {
        let current = element;
        let result;
        while (current = getElementParent(current, adapter)) {
          const cached = resultCache.get(current);
          if (cached === void 0) {
            result ??= { matches: false };
            result.matches = next(current);
            resultCache.set(current, result);
            if (result.matches) {
              return true;
            }
          } else {
            if (result) {
              result.matches = cached.matches;
            }
            return cached.matches;
          }
        }
        return false;
      };
    }
    case "_flexibleDescendant": {
      return function flexibleDescendant(element) {
        let current = element;
        do {
          if (next(current)) {
            return true;
          }
          current = getElementParent(current, adapter);
        } while (current);
        return false;
      };
    }
    case SelectorType.Parent: {
      return function parent(element) {
        return adapter.getChildren(element).some((element2) => adapter.isTag(element2) && next(element2));
      };
    }
    case SelectorType.Child: {
      return function child(element) {
        const parent = getElementParent(element, adapter);
        return parent !== null && next(parent);
      };
    }
    case SelectorType.Sibling: {
      return function sibling(element) {
        const siblings = adapter.getSiblings(element);
        for (const currentSibling of siblings) {
          if (equals(element, currentSibling)) {
            break;
          }
          if (adapter.isTag(currentSibling) && next(currentSibling)) {
            return true;
          }
        }
        return false;
      };
    }
    case SelectorType.Adjacent: {
      if (adapter.prevElementSibling) {
        return function adjacent(element) {
          const previous = adapter.prevElementSibling(element);
          return previous != null && next(previous);
        };
      }
      return function adjacent(element) {
        const siblings = adapter.getSiblings(element);
        let lastElement;
        for (const currentSibling of siblings) {
          if (equals(element, currentSibling)) {
            break;
          }
          if (adapter.isTag(currentSibling)) {
            lastElement = currentSibling;
          }
        }
        return !!lastElement && next(lastElement);
      };
    }
    case SelectorType.Universal: {
      if (selector.namespace != null && selector.namespace !== "*") {
        throw new Error("Namespaced universal selectors are not yet supported by css-select");
      }
      return next;
    }
  }
}

// node_modules/css-select/dist/compile.js
var DESCENDANT_TOKEN = { type: SelectorType.Descendant };
var FLEXIBLE_DESCENDANT_TOKEN = {
  type: "_flexibleDescendant"
};
var SCOPE_TOKEN = {
  type: SelectorType.Pseudo,
  name: "scope",
  data: null
};
function absolutize(token, { adapter }, context) {
  const hasContext = !!context?.every((element) => element === PLACEHOLDER_ELEMENT || adapter.isTag(element) && getElementParent(element, adapter) !== null);
  for (const t of token) {
    if (t.length > 0 && isTraversal2(t[0]) && t[0].type !== SelectorType.Descendant) {
    } else if (hasContext && !t.some(includesScopePseudo)) {
      t.unshift(DESCENDANT_TOKEN);
    } else {
      continue;
    }
    t.unshift(SCOPE_TOKEN);
  }
}
function compileToken(token, options, compilationContext) {
  for (const rules of token) {
    sortRules(rules);
  }
  const { context = compilationContext, rootFunc: rootFunction = trueFunc } = options;
  const isArrayContext = Array.isArray(context);
  const finalContext = context && (Array.isArray(context) ? context : [context]);
  if (options.relativeSelector !== false) {
    absolutize(token, options, finalContext);
  } else if (token.some((t) => t.length > 0 && isTraversal2(t[0]))) {
    throw new Error("Relative selectors are not allowed when the `relativeSelector` option is disabled");
  }
  let shouldTestNextSiblings = false;
  let query = falseFunc;
  combineLoop: for (const rules of token) {
    if (rules.length >= 2) {
      const [first, second] = rules;
      if (first.type !== SelectorType.Pseudo || first.name !== "scope") {
      } else if (isArrayContext && second.type === SelectorType.Descendant) {
        rules[1] = FLEXIBLE_DESCENDANT_TOKEN;
      } else if (second.type === SelectorType.Adjacent || second.type === SelectorType.Sibling) {
        shouldTestNextSiblings = true;
      }
    }
    let next = rootFunction;
    let hasExpensiveSubselector = false;
    for (const rule of rules) {
      next = compileGeneralSelector(next, rule, options, finalContext, compileToken, hasExpensiveSubselector);
      const quality = getQuality(rule);
      if (quality === 0) {
        hasExpensiveSubselector = true;
      }
      if (next === falseFunc) {
        continue combineLoop;
      }
    }
    if (next === rootFunction) {
      return rootFunction;
    }
    query = query === falseFunc ? next : or(query, next);
  }
  query.shouldTestNextSiblings = shouldTestNextSiblings;
  return query;
}
function or(a, b) {
  return (element) => a(element) || b(element);
}

// node_modules/css-select/dist/index.js
var defaultEquals = (a, b) => a === b;
var defaultOptions2 = {
  adapter: { ...dist_exports2, isTag: isTag2 },
  equals: defaultEquals
};
function convertOptionFormats(options) {
  const finalOptions = options ?? defaultOptions2;
  finalOptions.adapter ??= defaultOptions2.adapter;
  finalOptions.equals ??= finalOptions.adapter?.equals ?? defaultEquals;
  return finalOptions;
}
function compile2(selector, options, context) {
  const convertedOptions = convertOptionFormats(options);
  const next = _compileUnsafe(selector, convertedOptions, context);
  return next === falseFunc ? falseFunc : (element) => convertedOptions.adapter.isTag(element) && next(element);
}
function _compileUnsafe(selector, options, context) {
  return compileToken(typeof selector === "string" ? parse2(selector) : selector, convertOptionFormats(options), context);
}
function getSelectorFunction(searchFunction) {
  return function select(query, elements, options) {
    const convertedOptions = convertOptionFormats(options);
    if (typeof query !== "function") {
      query = _compileUnsafe(query, convertedOptions, elements);
    }
    const filteredElements = prepareContext(elements, convertedOptions.adapter, query.shouldTestNextSiblings);
    return searchFunction(query, filteredElements, convertedOptions);
  };
}
function prepareContext(elements, adapter, shouldTestNextSiblings = false) {
  if (shouldTestNextSiblings) {
    elements = appendNextSiblings(elements, adapter);
  }
  return Array.isArray(elements) ? adapter.removeSubsets(elements) : adapter.getChildren(elements);
}
function appendNextSiblings(element, adapter) {
  const elements = Array.isArray(element) ? [...element] : [element];
  const elementsLength = elements.length;
  for (let index = 0; index < elementsLength; index++) {
    const nextSiblings = getNextSiblings(elements[index], adapter);
    elements.push(...nextSiblings);
  }
  return elements;
}
var selectAll = getSelectorFunction((query, elements, options) => query === falseFunc || !elements || elements.length === 0 ? [] : findAll2(query, elements, options));
var selectOne = getSelectorFunction((query, elements, options) => query === falseFunc || !elements || elements.length === 0 ? null : findOne2(query, elements, options));
function is2(element, query, options) {
  return (typeof query === "function" ? query : compile2(query, options))(element);
}

// vendor/openpaper-core/src/html/stylesheet.ts
var IMPORT_VIEWPORT_WIDTH = 1440;
var IMPORT_VIEWPORT_HEIGHT = 900;
var MAX_RULES = 6e3;
var MAX_VAR_OUTPUT = 1e4;
var DYNAMIC_PSEUDOS = /* @__PURE__ */ new Set([
  "hover",
  "focus",
  "focus-within",
  "focus-visible",
  "active",
  "visited",
  "target",
  "target-within",
  "user-invalid",
  "user-valid",
  "autofill",
  "open",
  "popover-open",
  "modal",
  "fullscreen",
  "playing",
  "paused"
]);
var SHORTHANDS = {
  background: ["backgroundColor", "backgroundImage", "backgroundSize", "backgroundPosition", "backgroundRepeat", "backgroundClip", "backgroundOrigin", "backgroundAttachment"],
  margin: ["marginTop", "marginRight", "marginBottom", "marginLeft"],
  padding: ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"],
  border: ["borderWidth", "borderStyle", "borderColor", "borderTop", "borderRight", "borderBottom", "borderLeft"],
  borderRadius: ["borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius"],
  inset: ["top", "right", "bottom", "left"],
  gap: ["rowGap", "columnGap"],
  flex: ["flexGrow", "flexShrink", "flexBasis"],
  overflow: ["overflowX", "overflowY"],
  font: ["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight"],
  animation: ["animationName", "animationDuration", "animationTimingFunction", "animationDelay", "animationIterationCount", "animationDirection", "animationFillMode", "animationPlayState"],
  transition: ["transitionProperty", "transitionDuration", "transitionTimingFunction", "transitionDelay"],
  outline: ["outlineWidth", "outlineStyle", "outlineColor"]
};
function ensureBody(doc) {
  if (findElement(doc.children, (el) => el.name === "body")) return;
  const htmlEl = doc.children.find((n) => n instanceof Element2 && n.name === "html");
  const holder = htmlEl ?? doc;
  const body = new Element2("body", {}, holder.children);
  for (const c2 of body.children) c2.parent = body;
  if (htmlEl) {
    htmlEl.children = [body];
    body.parent = htmlEl;
    return;
  }
  const root = new Element2("html", {}, [body]);
  body.parent = root;
  root.parent = doc;
  doc.children = [root];
}
function styleElements(nodes, out = []) {
  for (const n of nodes) {
    if (!(n instanceof Element2)) continue;
    const name = n.name.toLowerCase();
    if (name === "style") out.push(n);
    else if (name !== "svg" && name !== "x-embed" && name !== "template") styleElements(n.children, out);
  }
  return out;
}
function textOf(el) {
  return el.children.map((c2) => c2 instanceof Text2 ? c2.data : "").join("");
}
function lengthPx(v) {
  const m = /^(-?\d*\.?\d+)(px|em|rem)?$/.exec(v.trim());
  if (!m) return null;
  return Number(m[1]) * (m[2] === "em" || m[2] === "rem" ? 16 : 1);
}
var COMPARE = {
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
  "=": (a, b) => a === b
};
var FLIP = { "<": ">", "<=": ">=", ">": "<", ">=": "<=", "=": "=" };
function rangeMatches(inner) {
  const parts = inner.split(/\s*(<=|>=|<|>|=)\s*/).map((p4) => p4.trim());
  if (parts.length !== 3 && parts.length !== 5) return null;
  const size = (name) => name === "width" ? IMPORT_VIEWPORT_WIDTH : name === "height" ? IMPORT_VIEWPORT_HEIGHT : null;
  const check = (left, op, right) => {
    const l = size(left);
    if (l !== null) {
      const r3 = lengthPx(right);
      return r3 === null ? null : COMPARE[op](l, r3);
    }
    const r2 = size(right);
    const lv = lengthPx(left);
    return r2 === null || lv === null ? null : COMPARE[FLIP[op]](r2, lv);
  };
  if (parts.length === 3) return check(parts[0].toLowerCase(), parts[1], parts[2].toLowerCase());
  const first = check(parts[0], parts[1], parts[2].toLowerCase());
  const second = check(parts[2].toLowerCase(), parts[3], parts[4]);
  return first === null || second === null ? null : first && second;
}
function featureMatches(feature) {
  const inner = /^\((.*)\)$/s.exec(feature.trim())?.[1]?.trim();
  if (!inner) return false;
  const range = /[<>=]/.test(inner) && !inner.includes(":") ? rangeMatches(inner) : null;
  if (range !== null) return range;
  const m = /^([a-z-]+)\s*(?::\s*(.+))?$/i.exec(inner);
  if (!m) return false;
  const name = m[1].toLowerCase();
  const value = (m[2] ?? "").trim().toLowerCase();
  switch (name) {
    case "min-width":
      return (lengthPx(value) ?? Infinity) <= IMPORT_VIEWPORT_WIDTH;
    case "max-width":
      return (lengthPx(value) ?? -Infinity) >= IMPORT_VIEWPORT_WIDTH;
    case "min-height":
      return (lengthPx(value) ?? Infinity) <= IMPORT_VIEWPORT_HEIGHT;
    case "max-height":
      return (lengthPx(value) ?? -Infinity) >= IMPORT_VIEWPORT_HEIGHT;
    case "prefers-reduced-motion":
      return value === "no-preference";
    case "prefers-color-scheme":
      return value === "light";
    case "hover":
    case "any-hover":
      return value === "hover";
    case "pointer":
    case "any-pointer":
      return value === "fine";
    case "orientation":
      return value === "landscape";
    default:
      return false;
  }
}
function mediaMatches(query) {
  return query.split(",").some((q) => {
    let rest = q.trim().toLowerCase();
    if (!rest) return false;
    if (rest.startsWith("not ")) return false;
    rest = rest.replace(/^only\s+/, "");
    const parts = rest.split(/\s+and\s+/);
    if (!parts[0].startsWith("(")) {
      const type = parts.shift();
      if (type !== "all" && type !== "screen") return false;
    }
    return parts.every(featureMatches);
  });
}
function specificityOf(selector) {
  let a = 0;
  let b = 0;
  let c2 = 0;
  for (const s of selector) {
    if (s.type === SelectorType.Attribute) {
      if (s.name === "id" && s.action === "equals" && s.ignoreCase === "quirks") a++;
      else b++;
    } else if (s.type === SelectorType.Pseudo) {
      if (s.name === "where") continue;
      if (Array.isArray(s.data) && ["not", "is", "matches", "has", "any"].includes(s.name)) {
        const inner = Math.max(0, ...s.data.map(specificityOf));
        a += Math.floor(inner / 1e6);
        b += Math.floor(inner % 1e6 / 1e3);
        c2 += inner % 1e3;
      } else b++;
    } else if (s.type === SelectorType.Tag || s.type === SelectorType.PseudoElement) c2++;
  }
  return a * 1e6 + b * 1e3 + c2;
}
function usable(selector, negated = false) {
  return selector.every((s) => {
    if (s.type === SelectorType.PseudoElement) return false;
    if (s.type === SelectorType.Pseudo) {
      if (DYNAMIC_PSEUDOS.has(s.name)) return negated;
      if (Array.isArray(s.data)) return s.data.every((inner) => usable(inner, s.name === "not" ? !negated : negated));
    }
    return true;
  });
}
function layerRank(c2, name) {
  let rank = c2.layers.get(name);
  if (rank === void 0) c2.layers.set(name, rank = c2.layers.size);
  return rank;
}
function collectRules(css, c2, layer) {
  for (const m of css.matchAll(/@layer\s+([^{};]+);/g)) {
    for (const name of m[1].split(",")) layerRank(c2, layer ? `${layer}.${name.trim()}` : name.trim());
  }
  for (const [prelude, body] of cssBlocks(css)) {
    if (c2.rules.length >= MAX_RULES) {
      c2.warnings.push(`Only the first ${MAX_RULES} style rules were applied.`);
      return;
    }
    if (prelude.startsWith("@")) {
      const at = /^@([a-z-]+)\s*(.*)$/is.exec(prelude);
      const kind = at?.[1]?.toLowerCase();
      const condition = at?.[2]?.trim() ?? "";
      if (kind === "media") {
        if (mediaMatches(condition)) collectRules(body, c2, layer);
      } else if (kind === "layer") {
        const name = condition || `<anonymous ${++c2.anonymous}>`;
        const path = layer ? `${layer}.${name}` : name;
        layerRank(c2, path);
        collectRules(body, c2, path);
      } else if (kind === "supports") {
        if (!/^not\b/i.test(condition)) collectRules(body, c2, layer);
      } else if (kind === "container") {
        const query = condition.slice(Math.max(0, condition.indexOf("(")));
        if (!query || mediaMatches(query)) collectRules(body, c2, layer);
      } else if (kind === "scope") collectRules(body, c2, layer);
      continue;
    }
    let selectors2;
    try {
      selectors2 = parse2(prelude);
    } catch {
      continue;
    }
    const decls = parseDeclarations(body);
    if (!decls.length) continue;
    for (const selector of selectors2) {
      if (!usable(selector)) continue;
      c2.rules.push({ selector, decls, specificity: specificityOf(selector), layer: layer === null ? Infinity : layerRank(c2, layer), order: c2.rules.length });
    }
  }
}
var TooLong = class extends Error {
};
function substituteVars(value, env) {
  if (!value.includes("var(") || !env.size) return value;
  const budget = { left: MAX_VAR_OUTPUT };
  try {
    return substitute(value, env, 0, budget);
  } catch (error) {
    if (error instanceof TooLong) return value;
    throw error;
  }
}
function substitute(value, env, depth, budget) {
  if (!value.includes("var(") || depth > 8) return value;
  let out = "";
  let i = 0;
  const add = (text2) => {
    budget.left -= text2.length;
    if (budget.left < 0) throw new TooLong();
    out += text2;
  };
  while (i < value.length) {
    const start = value.indexOf("var(", i);
    if (start < 0) {
      add(value.slice(i));
      break;
    }
    add(value.slice(i, start));
    let depthP = 0;
    let end = start + 3;
    for (; end < value.length; end++) {
      if (value[end] === "(") depthP++;
      else if (value[end] === ")" && --depthP === 0) break;
    }
    const inner = value.slice(start + 4, end);
    const comma = topLevelComma(inner);
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    const known = env.get(name);
    if (known !== void 0) add(substitute(known, env, depth + 1, budget));
    else add(value.slice(start, end + 1));
    i = end + 1;
  }
  return out;
}
function topLevelComma(s) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === "," && depth === 0) return i;
  }
  return -1;
}
function setDecl(map, prop, value) {
  for (const k4 of SHORTHANDS[prop] ?? []) delete map[k4];
  delete map[prop];
  map[prop] = value;
}
function cascadeOrder(important) {
  return (x, y) => (important ? y.layer - x.layer : x.layer - y.layer) || x.specificity - y.specificity || x.order - y.order;
}
var last = null;
function parseStyledFragment(html) {
  if (last?.html === html) return last.result;
  const result = parse4(html);
  last = { html, result };
  return result;
}
function parse4(html) {
  const doc = parseHtml(html);
  const sheets = styleElements(doc.children);
  const warnings = [];
  if (!sheets.length) return { nodes: bodyContent(doc), keyframes: [], rootStyles: {}, warnings };
  ensureBody(doc);
  const css = sheets.map(textOf).join("\n");
  const keyframes = keyframesFromCss(css, warnings);
  const collected = { rules: [], warnings, layers: /* @__PURE__ */ new Map(), anonymous: 0 };
  collectRules(css, collected, null);
  const matched = /* @__PURE__ */ new Map();
  for (const rule of collected.rules) {
    let hits2;
    try {
      hits2 = selectAll([rule.selector], doc);
    } catch {
      continue;
    }
    for (const el of hits2) {
      const list = matched.get(el);
      if (list) list.push(rule);
      else matched.set(el, [rule]);
    }
  }
  const rootStyles = {};
  const visit = (nodes, env) => {
    for (const n of nodes) {
      if (!(n instanceof Element2)) continue;
      const tag = n.name.toLowerCase();
      if (tag === "style" || tag === "script" || tag === "template") continue;
      const own = matched.get(n) ?? [];
      const inline2 = parseDeclarations(n.attribs.style);
      const ordered = [
        ...[...own].sort(cascadeOrder(false)).flatMap((r2) => r2.decls.filter((d) => !d.important)),
        ...inline2.filter((d) => !d.important),
        ...[...own].sort(cascadeOrder(true)).flatMap((r2) => r2.decls.filter((d) => d.important)),
        ...inline2.filter((d) => d.important)
      ];
      let scope = env;
      const custom = ordered.filter((d) => d.prop.startsWith("--"));
      if (custom.length) {
        const next = new Map(env);
        for (const d of custom) next.set(d.prop, d.value);
        scope = next;
      }
      const root = tag === "html" || tag === "body";
      if (own.length || root || scope.size && n.attribs.style?.includes("var(")) {
        const styles = {};
        for (const d of ordered) if (!d.prop.startsWith("--")) setDecl(styles, d.prop, substituteVars(d.value, scope));
        const text2 = styleMapToCss(styles);
        if (text2) n.attribs.style = text2;
        else delete n.attribs.style;
        if (root) Object.assign(rootStyles, styles);
      }
      if (tag !== "x-embed") visit(n.children, scope);
    }
  };
  visit(doc.children, /* @__PURE__ */ new Map());
  return { nodes: bodyContent(doc), keyframes, rootStyles, warnings };
}

// vendor/openpaper-core/src/html/import.ts
var INHERIT_SET = new Set(INHERITED_TEXT_PROPS);
var COPIED_FROM_PARENT = ["display", "overflow", "overflowX", "overflowY", "textDecoration", "textDecorationLine", "textDecorationColor", "textDecorationStyle", "textDecorationThickness", "textUnderlineOffset", "WebkitLineClamp"];
function pickInherited(styles) {
  const out = {};
  for (const [k4, v] of Object.entries(styles)) if (INHERIT_SET.has(k4)) out[k4] = v;
  return out;
}
function whiteSpaceOf(own, tag, parent) {
  const ws = own.whiteSpace ?? (own.whiteSpaceCollapse === "preserve" ? "pre-wrap" : void 0);
  if (ws && ["normal", "nowrap", "pre", "pre-wrap", "pre-line", "break-spaces"].includes(ws)) return ws;
  if (tag === "pre" || tag === "textarea") return "pre";
  return parent;
}
function preserves(ws) {
  return ws === "pre" || ws === "pre-wrap" || ws === "break-spaces";
}
function collapse(text2, ws) {
  if (preserves(ws)) return text2;
  if (ws === "pre-line") {
    return text2.split(/\r?\n/).map((l) => l.replace(/[\t\f ]+/g, " ").trim()).join("\n");
  }
  return text2.replace(/[\t\n\r\f ]+/g, " ");
}
function displayOf(el, own) {
  if (own.display) return own.display;
  const tag = el.name.toLowerCase();
  if (DEFAULT_INLINE_BLOCK.has(tag)) return "inline-block";
  return void 0;
}
function isBlockLevel(n) {
  if (!n || !isElement(n)) return false;
  const own = inlineStyle(n);
  const d = own.display;
  if (d) return /^(block|flex|grid|table|list-item|flow-root)$/.test(d);
  return BLOCK_TAGS.has(n.name.toLowerCase());
}
function isAbsoluteEl(n) {
  if (!n || !isElement(n)) return false;
  const p4 = inlineStyle(n).position;
  return p4 === "absolute" || p4 === "fixed";
}
function isBlank(n) {
  return isText2(n) && !/[^\t\n\r\f ]/.test(n.data);
}
function meaningfulChildren(el) {
  return el.children.filter((c2) => isText2(c2) ? !isBlank(c2) : isElement(c2) && !SKIPPED_TAGS.has(c2.name.toLowerCase()));
}
function isTextLike(n) {
  if (isText2(n)) return true;
  if (!isElement(n)) return false;
  const tag = n.name.toLowerCase();
  if (tag === "br") return true;
  if (SKIPPED_TAGS.has(tag)) return true;
  if (NON_TEXT_INLINE.has(tag)) return false;
  const own = inlineStyle(n);
  if (own.position === "absolute" || own.position === "fixed") return false;
  const display = own.display;
  const inline2 = display ? /^inline(-block)?$/.test(display) || display === "contents" : INLINE_TAGS.has(tag);
  if (!inline2) return false;
  if (display === "inline-block" && hasBoxStyles(own)) return false;
  return n.children.every(isTextLike);
}
function canFlatten(el, own) {
  const tag = el.name.toLowerCase();
  const d = own.display;
  const forced = attr(el, "data-paper-component") === "Text";
  const okDisplay = d ? /^(block|inline|inline-block|list-item|flow-root)$/.test(d) : BLOCK_TAGS.has(tag) || INLINE_TAGS.has(tag) || forced;
  if (!okDisplay) return false;
  const meaningful = meaningfulChildren(el);
  if (meaningful.length < (forced ? 1 : 2)) return false;
  return el.children.every((c2) => isTextLike(c2) || isBlank(c2));
}
function collapsePieces(pieces) {
  const spaced = [];
  let prev = "";
  pieces.forEach((piece, p4) => {
    for (const c2 of piece.text) {
      const blank = c2 === " " || c2 === "	";
      if (!(blank && (prev === " " || prev === "	"))) spaced.push({ c: blank ? " " : c2, p: p4 });
      prev = c2;
    }
  });
  const chars = [];
  for (let i = 0; i < spaced.length; i++) {
    const ch = spaced[i];
    if (ch.c === " " && spaced[i + 1]?.c === "\n") continue;
    chars.push(ch);
    if (ch.c === "\n" && spaced[i + 1]?.c === " ") i++;
  }
  let start = 0;
  let end = chars.length;
  while (start < end && chars[start].c === " ") start++;
  while (end > start && chars[end - 1].c === " ") end--;
  if (end > start && chars[end - 1].c === "\n") end--;
  const out = [];
  let last2 = -1;
  for (let i = start; i < end; i++) {
    const { c: c2, p: p4 } = chars[i];
    if (p4 === last2) out[out.length - 1].text += c2;
    else out.push({ text: c2, styles: pieces[p4].styles });
    last2 = p4;
  }
  return out;
}
function flattenText(el, ws) {
  const parts = [];
  const walk = (node, mode, styles) => {
    if (isText2(node)) {
      parts.push({ text: collapse(node.data, mode), styles });
      return;
    }
    if (!isElement(node)) return;
    const tag = node.name.toLowerCase();
    if (SKIPPED_TAGS.has(tag)) return;
    if (tag === "br") {
      parts.push({ text: "\n", styles });
      return;
    }
    const own = inlineStyle(node);
    const next = whiteSpaceOf(own, tag, mode);
    const inner = inlineRunStyles(tag, own, styles);
    for (const child of node.children) walk(child, next, inner);
  };
  for (const child of el.children) walk(child, ws, {});
  const pieces = preserves(ws) ? parts.filter((p4) => p4.text) : collapsePieces(parts);
  return { text: pieces.map((p4) => p4.text).join(""), pieces };
}
function labelFor(tag, component) {
  switch (tag) {
    case "input":
      return { label: "Input", modified: true };
    case "select":
      return { label: "Select", modified: true };
    case "textarea":
      return { label: "Text Area", modified: true };
    case "button":
      return { label: "Button", modified: true };
    default:
      return { label: component, modified: false };
  }
}
function objectFitToBackgroundSize(fit2) {
  switch (fit2) {
    case "cover":
      return "cover";
    case "contain":
    case "scale-down":
      return "contain";
    case "none":
      return "auto";
    default:
      return "100% 100%";
  }
}
function gcd(a, b) {
  return b ? gcd(b, a % b) : a;
}
function attributeSize(el, s, fallback) {
  const dim = (name) => {
    const v = attr(el, name)?.trim();
    if (!v) return void 0;
    return /^\d+(\.\d+)?$/.test(v) ? `${v}px` : v;
  };
  const w = dim("width");
  const h = dim("height");
  if (!s.width && w) s.width = w;
  if (!s.height && h) s.height = h;
  if (!s.width && !s.height) {
    s.width = `${fallback.width}px`;
    s.height = `${fallback.height}px`;
  } else if ((!s.width || !s.height) && !s.aspectRatio) s.aspectRatio = `${fallback.width} / ${fallback.height}`;
}
function playbackAttrs2(el) {
  const out = {};
  const loop = attr(el, "loop");
  if (loop !== void 0 && /^(false|0|no)$/i.test(loop.trim())) out.loop = "false";
  const speed2 = Number(attr(el, "speed") ?? attr(el, "playbackrate") ?? "");
  if (Number.isFinite(speed2) && speed2 > 0 && speed2 !== 1) out.speed = String(Math.min(16, speed2));
  return Object.keys(out).length ? out : void 0;
}
var SAFE_PAGE = /^https?:\/\//i;
function renameImportedAnimations(roots, renames) {
  if (!renames.size) return;
  const visit = (n) => {
    for (const prop of ["animation", "animationName"]) {
      const v = n.styles[prop];
      if (v) n.styles[prop] = renameAnimationValue(prop, v, renames);
    }
    if (n.svg) n.svg = renameSvgAnimations(n.svg, renames);
    n.children.forEach(visit);
  };
  roots.forEach(visit);
}
function importedAnimationNames(roots) {
  const names = /* @__PURE__ */ new Set();
  const visit = (n) => {
    for (const name of animationNames("animation", n.styles.animation)) names.add(name);
    for (const name of animationNames("animationName", n.styles.animationName)) names.add(name);
    for (const name of svgAnimationNames(n.svg)) names.add(name);
    n.children.forEach(visit);
  };
  roots.forEach(visit);
  return names;
}
function importHtml(html, opts = {}) {
  const styled = parseStyledFragment(html);
  const warnings = [...styled.warnings];
  const keyframes = new Map(styled.keyframes.map((k4) => [k4.name, k4]));
  const topLevel = [];
  const rootCtx = { inherited: pickInherited(styled.rootStyles), whiteSpace: whiteSpaceOf(styled.rootStyles, "body", "normal") };
  const svgMarkup = (markup2) => {
    const found = [];
    const clean2 = cleanSvgMarkup(markup2, found);
    for (const k4 of found) if (!keyframes.has(k4.name)) keyframes.set(k4.name, k4);
    return clean2;
  };
  const resolveUrlsInStyles = (styles) => {
    for (const [k4, v] of Object.entries(styles)) {
      if (!v.includes("url(")) continue;
      let out = v;
      for (const url of cssUrls(v)) {
        if (url.startsWith("paper-gen://")) continue;
        const r2 = opts.resolveImage?.(url);
        if (r2 === null) {
          out = out.replace(/url\([^)]*\)/, "none");
        } else if (r2) out = out.split(url).join(r2.url);
      }
      styles[k4] = out;
    }
  };
  const makeBuild = (node, raw, tag, el, parent, inherited) => ({
    node,
    raw,
    tag,
    el,
    parent,
    children: [],
    inheritedAtNode: inherited,
    absolute: raw.position === "absolute" || raw.position === "fixed",
    isReplaced: tag === "img" || tag === "svg" || tag === "video" || tag === "iframe" || tag === "x-embed" || LOTTIE_TAGS.has(tag)
  });
  const attach = (build, parent) => {
    if (build.absolute) {
      let cb = parent;
      const fixed = build.raw.position === "fixed";
      while (cb) {
        const p4 = cb.raw.position;
        const establishes = fixed ? !!(cb.raw.transform || cb.raw.filter || cb.raw.perspective || cb.raw.backdropFilter || cb.raw.contain || cb.raw.willChange) : p4 === "relative" || p4 === "absolute" || p4 === "fixed" || p4 === "sticky" || !!cb.raw.transform;
        if (establishes) break;
        cb = cb.parent;
      }
      if (fixed) {
        build.raw.position = "absolute";
        build.node.styles.position = "absolute";
      }
      if (cb !== parent) {
        if (!cb) {
          build.parent = null;
          topLevel.push(build);
          return;
        }
        build.parent = cb;
        cb.children.push(build);
        return;
      }
    }
    build.parent = parent;
    if (parent) parent.children.push(build);
    else topLevel.push(build);
  };
  const textBuild = (text2, parent, ctx) => {
    const node = {
      component: "Text",
      label: "Text",
      labelIsModified: false,
      styles: {},
      textValue: text2,
      isVisible: true,
      isLocked: false,
      children: []
    };
    const raw = {};
    for (const k4 of COPIED_FROM_PARENT) if (parent.raw[k4] !== void 0) raw[k4] = parent.raw[k4];
    if (parent.raw.backgroundClip === "text" || parent.raw.WebkitBackgroundClip === "text") {
      for (const k4 of ["backgroundImage", "backgroundColor", "backgroundClip", "WebkitBackgroundClip"]) {
        if (parent.raw[k4] !== void 0) raw[k4] = parent.raw[k4];
      }
    }
    const b = makeBuild(node, raw, "#text", null, parent, ctx.inherited);
    b.createdFrom = parent;
    return b;
  };
  const visitChildren = (el, build, ctx) => {
    const own = build.raw;
    const children = el.children;
    const nonAbsoluteSiblings = (except) => children.some((c2) => c2 !== except && !(isElement(c2) && (SKIPPED_TAGS.has(c2.name.toLowerCase()) || isAbsoluteEl(c2))) && !(isText2(c2) && !c2.data.length));
    const boxy = hasBoxStyles(own);
    const nowrapWithWidth = own.whiteSpace === "nowrap" && !!own.width;
    const parentDisplay = own.display;
    const flexLike = !!parentDisplay && /(flex|grid|table)/.test(parentDisplay);
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (isText2(child)) {
        let text2 = collapse(child.data, ctx.whiteSpace);
        if (!preserves(ctx.whiteSpace)) {
          const prev = children[i - 1];
          const next = children[i + 1];
          const atStart = !prev || flexLike || isBlockLevel(prev) || isElement(prev) && flexLike;
          const atEnd = !next || flexLike || isBlockLevel(next) || isElement(next) && flexLike;
          if (atStart) text2 = text2.replace(/^[ ]+/, "");
          if (atEnd) text2 = text2.replace(/[ ]+$/, "");
          if (!atEnd && next && isElement(next) && /[A-Za-z]$/.test(text2)) {
            const nextText = isElement(next) ? next.children.find(isText2)?.data ?? "" : "";
            if (/^[A-Za-z]/.test(nextText) && !text2.endsWith(" ")) text2 += " ";
          }
        }
        if (!text2 || !preserves(ctx.whiteSpace) && !text2.trim()) continue;
        const separate = nonAbsoluteSiblings(child) || boxy || nowrapWithWidth || build.node.component !== "Frame";
        if (separate) {
          const tb = textBuild(text2, build, ctx);
          attach(tb, build);
        } else {
          becomeText(build, text2);
        }
        continue;
      }
      if (isElement(child)) visitElement(child, build, ctx);
    }
  };
  const becomeText = (build, text2) => {
    const n = build.node;
    n.component = "Text";
    n.textValue = text2;
    if (!n.labelIsModified) n.label = "Text";
    const s = build.raw;
    const display = s.display;
    if (display === "flex" || display === "inline-flex") {
      const column = (s.flexDirection ?? "row").startsWith("column");
      const horizontal = column ? s.alignItems : s.justifyContent;
      const vertical = column ? s.justifyContent : s.alignItems;
      if (!s.textAlign) {
        if (horizontal === "center") s.textAlign = "center";
        else if (horizontal === "flex-end" || horizontal === "end" || horizontal === "right") s.textAlign = "right";
      }
      if (!s.alignContent) {
        if (vertical === "center") s.alignContent = "center";
        else if (vertical === "flex-end" || vertical === "end") s.alignContent = "end";
      }
      if (display === "inline-flex") s.display = "inline-block";
      else delete s.display;
      for (const k4 of ["justifyContent", "alignItems", "flexDirection", "flexWrap", "gap", "rowGap", "columnGap"]) delete s[k4];
    }
  };
  const visitElement = (el, parent, ctx) => {
    const tag = el.name.toLowerCase();
    if (SKIPPED_TAGS.has(tag)) return;
    const own = inlineStyle(el);
    const visible = !(hasAttr(el, "hidden") || own.display === "none");
    if (own.display === "none") delete own.display;
    const display = displayOf(el, own);
    if (display && !own.display) own.display = display;
    if (own.display === "list-item") delete own.display;
    const layerName = attr(el, "layer-name");
    const locked = hasAttr(el, "data-paper-locked");
    resolveUrlsInStyles(own);
    const nextInherited = { ...ctx.inherited, ...pickInherited(own) };
    const nextCtx = { inherited: nextInherited, whiteSpace: whiteSpaceOf(own, tag, ctx.whiteSpace) };
    const base = (component2) => {
      const l = labelFor(tag, component2);
      return {
        component: component2,
        label: layerName !== void 0 ? layerName.slice(0, 200) : l.label,
        labelIsModified: layerName !== void 0 || l.modified,
        styles: {},
        isVisible: visible,
        isLocked: locked,
        children: []
      };
    };
    if (tag === "x-paper-clone") {
      const sourceId = attr(el, "node-id");
      if (!sourceId || !opts.nodeExists?.(sourceId)) return;
      const node2 = base("Frame");
      node2.cloneOf = sourceId;
      if (layerName === void 0) node2.labelIsModified = false;
      node2.styles = own;
      const b2 = makeBuild(node2, own, tag, el, parent, ctx.inherited);
      attach(b2, parent);
      for (const child of el.children) if (isElement(child)) visitElement(child, b2, nextCtx);
      return;
    }
    if (tag === "x-shader") {
      const type = (attr(el, "type") ?? attr(el, "name") ?? "").trim();
      const shader = findShader(type);
      if (!shader) {
        warnings.push(`Unknown shader type "${type}". See get_guide({ topic: "shaders" }) for the list.`);
        return;
      }
      const preset = attr(el, "preset");
      const { props: base0, background } = shaderPresetProps(shader, preset ?? "Default");
      const patch = {};
      const reserved2 = /* @__PURE__ */ new Set(["type", "name", "preset", "style", "layer-name", "data-paper-locked", "hidden", "id", "class"]);
      for (const [rawKey, value] of Object.entries(el.attribs)) {
        const key = rawKey.toLowerCase();
        if (reserved2.has(key)) continue;
        const camel = key.replace(/-([a-z])/g, (_m, c2) => c2.toUpperCase());
        const param = shader.params.find((p4) => p4.name.toLowerCase() === camel.toLowerCase());
        if (!param && camel !== "frame") {
          warnings.push(`${shader.label} has no parameter "${rawKey}" (ignored). Parameters: ${shader.params.map((p4) => p4.name).join(", ")}.`);
          continue;
        }
        if (param?.kind === "image") {
          const src = value.trim();
          const resolved = src ? opts.resolveImage?.(src) : null;
          if (resolved === null && src) warnings.push(`Could not load the image for ${shader.label}: ${src}`);
          if (resolved) patch.image = resolved.url;
          else if (resolved === void 0 && src) patch.image = src;
          continue;
        }
        patch[param?.name ?? camel] = value;
      }
      let props = base0;
      for (const [k4, v] of Object.entries(patch)) {
        try {
          props = applyShaderPropsPatch(shader, props, { [k4]: v });
        } catch (error) {
          warnings.push(error instanceof Error ? error.message : String(error));
        }
      }
      const node2 = base(shader.component);
      if (layerName === void 0) node2.label = shader.label;
      node2.props = props;
      const s = { ...own };
      s.width ??= `${SHADER_DEFAULT_SIZE.width}px`;
      s.height ??= `${SHADER_DEFAULT_SIZE.height}px`;
      if (background && !s.backgroundColor && !s.background && !s.backgroundImage) s.backgroundColor = background;
      node2.styles = s;
      attach(makeBuild(node2, s, tag, el, parent, ctx.inherited), parent);
      return;
    }
    if (tag === "svg") {
      const node2 = base("SVG");
      if (layerName === void 0) node2.label = "SVG";
      node2.svg = svgMarkup(dist_default2(el, { xmlMode: true, selfClosingTags: true }));
      const s = { ...own };
      s.display ??= "inline-block";
      const color2 = nextInherited.color ?? opts.defaultColor;
      if (color2 && !s.color) s.color = color2;
      node2.styles = s;
      attach(makeBuild(node2, s, tag, el, parent, ctx.inherited), parent);
      return;
    }
    if (tag === "video") {
      const sources = el.children.filter((c2) => isElement(c2) && c2.name.toLowerCase() === "source");
      const preferred = sources.find((c2) => /mp4|webm/i.test(attr(c2, "type") ?? attr(c2, "src") ?? "")) ?? sources[0];
      const src = (attr(el, "src") ?? (preferred ? attr(preferred, "src") : void 0) ?? "").trim();
      const resolved = src ? opts.resolveMedia?.(src) : null;
      const url = resolved === void 0 ? src : resolved?.url;
      if (!url) {
        warnings.push(src ? `Could not load the video ${src}` : "A <video> without a src was skipped.");
        return;
      }
      const node2 = base("Video");
      if (layerName === void 0) node2.label = "Video";
      node2.src = url;
      const s = { ...own };
      attributeSize(el, s, { width: resolved?.width ?? 640, height: resolved?.height ?? 360 });
      node2.styles = s;
      const playback = playbackAttrs2(el);
      if (playback) node2.attrs = playback;
      attach(makeBuild(node2, s, tag, el, parent, ctx.inherited), parent);
      return;
    }
    if (LOTTIE_TAGS.has(tag)) {
      const src = (attr(el, "src") ?? "").trim();
      const resolved = src ? opts.resolveMedia?.(src) : null;
      const url = resolved === void 0 ? src : resolved?.url;
      if (!url) {
        warnings.push(src ? `Could not load the Lottie animation ${src}` : `A <${tag}> without a src was skipped.`);
        return;
      }
      const node2 = base("Lottie");
      if (layerName === void 0) node2.label = "Lottie";
      node2.src = url;
      const s = { ...own };
      attributeSize(el, s, { width: resolved?.width ?? 300, height: resolved?.height ?? 300 });
      node2.styles = s;
      const playback = playbackAttrs2(el);
      if (playback) node2.attrs = playback;
      attach(makeBuild(node2, s, tag, el, parent, ctx.inherited), parent);
      return;
    }
    if (tag === "x-embed" || tag === "iframe") {
      const node2 = base("Embed");
      if (layerName === void 0) node2.label = "Embed";
      if (tag === "x-embed") {
        node2.html = dist_default2(el.children, { decodeEntities: true });
      } else {
        const srcdoc = attr(el, "srcdoc");
        const src = (attr(el, "src") ?? "").trim();
        if (srcdoc) node2.html = srcdoc;
        else if (SAFE_PAGE.test(src)) node2.src = src;
        else {
          warnings.push(src ? `Only http(s) pages can be embedded (${src.slice(0, 80)})` : "An <iframe> without src or srcdoc was skipped.");
          return;
        }
      }
      if (node2.html !== void 0 && !node2.html.trim()) {
        warnings.push("An empty <x-embed> was skipped.");
        return;
      }
      const s = { ...own };
      attributeSize(el, s, tag === "iframe" ? { width: 300, height: 150 } : { width: 400, height: 300 });
      node2.styles = s;
      attach(makeBuild(node2, s, tag, el, parent, ctx.inherited), parent);
      return;
    }
    if (tag === "img") {
      const src = (attr(el, "src") ?? "").trim();
      if (src.startsWith("paper-gen://")) {
        const node3 = base("Rectangle");
        node3.generate = src;
        node3.styles = { ...own };
        attach(makeBuild(node3, node3.styles, tag, el, parent, ctx.inherited), parent);
        return;
      }
      const resolved = src ? opts.resolveImage?.(src) : null;
      if (resolved?.svgMarkup) {
        const node3 = base("SVG");
        if (layerName === void 0) node3.label = "SVG";
        node3.svg = svgMarkup(resolved.svgMarkup);
        node3.styles = { ...own, display: own.display ?? "inline-block" };
        attach(makeBuild(node3, node3.styles, "svg", el, parent, ctx.inherited), parent);
        return;
      }
      const node2 = base("Rectangle");
      const s = { ...own };
      const fit2 = s.objectFit;
      const position = s.objectPosition;
      delete s.objectFit;
      delete s.objectPosition;
      const url = resolved === void 0 ? src : resolved?.url;
      if (url) {
        s.backgroundImage = `url("${url}")`;
        s.backgroundSize = objectFitToBackgroundSize(fit2);
        s.backgroundPosition = position ?? "center";
        s.backgroundRepeat = "no-repeat";
        const w = resolved?.width;
        const h = resolved?.height;
        const hasW = !!s.width && s.width !== "auto";
        const hasH = !!s.height && s.height !== "auto";
        if (w && h) {
          const g = gcd(Math.round(w), Math.round(h)) || 1;
          if (!hasW && !hasH) {
            s.width = `${Math.round(w)}px`;
            s.height = `${Math.round(h)}px`;
          }
          if (!(hasW && hasH)) s.aspectRatio = `${Math.round(w) / g} / ${Math.round(h) / g}`;
        }
      }
      node2.styles = s;
      attach(makeBuild(node2, s, tag, el, parent, ctx.inherited), parent);
      return;
    }
    if (tag === "input" || tag === "textarea" || tag === "select") {
      const type = (attr(el, "type") ?? "text").toLowerCase();
      if (tag === "input" && (type === "checkbox" || type === "radio") && own.appearance !== "none") {
        visitCheckbox(el, own, type, parent, ctx, base);
        return;
      }
      if (tag === "input" && ["hidden", "file", "range", "color", "image"].includes(type)) return;
      const node2 = base("Frame");
      const s = { ...own };
      s.display = s.display === "inline-block" || s.display === "inline" || !s.display ? "inline-flex" : s.display;
      if (s.display === "block") s.display = "flex";
      s.alignItems ??= "center";
      node2.styles = s;
      const b2 = makeBuild(node2, s, tag, el, parent, ctx.inherited);
      attach(b2, parent);
      let value = attr(el, "value") ?? "";
      if (tag === "textarea") value = el.children.filter(isText2).map((t) => t.data).join("");
      if (tag === "select") {
        const options = el.children.filter((c2) => isElement(c2) && c2.name.toLowerCase() === "option");
        const selected = options.find((o) => hasAttr(o, "selected")) ?? options[0];
        value = selected ? selected.children.filter(isText2).map((t) => t.data).join("").trim() : "";
      }
      if (tag === "input" && ["submit", "reset", "button"].includes(type) && !value) value = type === "reset" ? "Reset" : "Submit";
      const placeholder = attr(el, "placeholder");
      const text2 = value || placeholder || "";
      if (text2) {
        const tb = textBuild(collapse(text2, tag === "textarea" ? "pre-wrap" : "normal").trim() || text2, b2, nextCtx);
        Object.assign(tb.raw, { height: "fit-content", width: "100%", overflow: "clip", textOverflow: "ellipsis", whiteSpace: "nowrap" });
        delete tb.raw.display;
        if (!value && placeholder) {
          const extra = attr(el, "data-paper-placeholder-styles");
          Object.assign(tb.raw, extra ? parseInlineStyle(extra) : { opacity: "0.5" });
        }
        attach(tb, b2);
      }
      return;
    }
    const hasChildNodes = el.children.some((c2) => isText2(c2) || isElement(c2) && !SKIPPED_TAGS.has(c2.name.toLowerCase()));
    const forcedRect = attr(el, "paper-node") === "Rectangle";
    const component = (hasChildNodes || layerName !== void 0) && !forcedRect ? "Frame" : "Rectangle";
    const node = base(component);
    node.styles = own;
    const b = makeBuild(node, own, tag, el, parent, ctx.inherited);
    attach(b, parent);
    if (b.absolute) foldAbsoluteMargins(own);
    if (component !== "Frame") return;
    if (canFlatten(el, own)) {
      const { text: text2, pieces } = flattenText(el, nextCtx.whiteSpace);
      const flatCtx = { inherited: nextInherited, whiteSpace: "pre" };
      if (text2) {
        if (hasBoxStyles(own) || own.whiteSpace === "nowrap" && own.width) {
          const tb = textBuild(text2, b, flatCtx);
          tb.raw.whiteSpace = "pre-wrap";
          tb.pieces = pieces;
          attach(tb, b);
        } else {
          becomeText(b, text2);
          b.inheritedAtNode = { ...ctx.inherited };
          b.pieces = pieces;
          if (/\n|  /.test(text2)) own.whiteSpace ??= "pre-wrap";
        }
      }
      return;
    }
    visitChildren(el, b, nextCtx);
  };
  const visitCheckbox = (el, own, type, parent, ctx, base) => {
    const checked = hasAttr(el, "checked");
    const accent = own.accentColor ?? "rgb(0, 122, 255)";
    const node = base("Frame");
    node.label = type === "radio" ? "Radio" : "Checkbox";
    node.labelIsModified = true;
    const s = {
      width: "13px",
      height: "13px",
      borderRadius: type === "radio" ? "9999px" : "2px",
      border: `1px solid ${checked ? accent : "rgb(199, 199, 199)"}`,
      backgroundColor: checked ? accent : "#FFFFFF",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: "0",
      ...own
    };
    node.styles = s;
    const b = makeBuild(node, s, "input", el, parent, ctx.inherited);
    attach(b, parent);
    if (checked) {
      const mark = {
        component: "Rectangle",
        label: type === "radio" ? "Dot" : "Check",
        labelIsModified: true,
        styles: type === "radio" ? { width: "7px", height: "7px", borderRadius: "9999px", backgroundColor: "#FFFFFF" } : { width: "5px", height: "9px", borderRight: "2px solid #FFFFFF", borderBottom: "2px solid #FFFFFF", rotate: "45deg", marginTop: "-2px" },
        isVisible: true,
        isLocked: false,
        children: []
      };
      attach(makeBuild(mark, mark.styles, "span", null, b, ctx.inherited), b);
    }
  };
  for (const node of styled.nodes) {
    if (isElement(node)) visitElement(node, null, rootCtx);
  }
  const finalize = (b) => {
    for (const c2 of b.children) finalize(c2);
    const n = b.node;
    if (n.cloneOf) {
      n.styles = { ...b.raw };
      delete n.styles.position;
      if (b.absolute) n.styles.position = "absolute";
      return;
    }
    if (n.component === "Text") {
      const own = { ...b.raw };
      const s = { ...b.inheritedAtNode, ...pickInherited(own), ...own };
      if (b.createdFrom) {
        for (const k4 of Object.keys(s)) if (!INHERIT_SET.has(k4) && !(k4 in own)) delete s[k4];
      }
      s.fontSize ??= "16px";
      s.color ??= s.WebkitTextFillColor ?? "#000000";
      s.fontFamily ??= "system-ui, sans-serif";
      n.styles = normalizeNodeStyles(s, { isText: true, isSvg: false });
      const siblingsInline = (b.parent?.children ?? topLevel).some((x) => x !== b && /^inline/.test(x.raw.display ?? ""));
      if (n.styles.display === "inline" || siblingsInline && n.styles.display && /^inline/.test(n.styles.display)) {
        n.styles.display = "inline-block";
      }
      if (b.pieces) {
        const { runs, hoist } = normalizeRuns(b.pieces, n.styles);
        Object.assign(n.styles, hoist);
        if (runs) n.textRuns = runs;
      }
      return;
    }
    n.styles = normalizeNodeStyles(b.raw, { isText: false, isSvg: n.component === "SVG", isReplaced: b.isReplaced });
  };
  for (const b of topLevel) finalize(b);
  const postPass = (list, parentStyles) => {
    for (const b of list) postPass(b.children, b.node.styles);
    reorderByStacking(list);
    for (const b of list) {
      const s = b.node.styles;
      const kids = b.children;
      if (b.node.component === "Frame" && kids.length && !b.node.cloneOf) {
        const d = s.display;
        if ((!d || /^(block|inline|inline-block|flow-root)$/.test(d)) && kids.every((k4) => k4.node.styles.position === "absolute")) {
          s.display = FREEFORM_DISPLAY;
          for (const k4 of kids) delete k4.node.styles.position;
        }
      }
      if (parentStyles) stripInertStyles(s, parentStyles.display, b.node.component === "Text");
    }
    negativeMarginsToGap(list, parentStyles);
  };
  postPass(topLevel, null);
  const isEmpty = (n) => !n.children.length && !n.textValue && !n.svg && !n.src && n.html === void 0 && !n.cloneOf && !n.generate && !n.props && Object.keys(n.styles).length === 0;
  const positioned = (n, parentDisplay) => n.styles.position === "absolute" || parentDisplay === FREEFORM_DISPLAY;
  const invisible = (n) => n.styles.opacity === "0" || n.styles.visibility === "hidden" || n.styles.overflow === "clip" && (pxValue(n.styles.width) ?? 2) <= 1 && (pxValue(n.styles.height) ?? 2) <= 1;
  const toNodes = (list, parentDisplay, isTop) => {
    const out = [];
    for (const b of list) {
      const n = b.node;
      n.children = toNodes(b.children, n.styles.display, false);
      const pos = positioned(n, parentDisplay);
      const flexParent = !!parentDisplay && /(flex|grid)/.test(parentDisplay);
      if (isEmpty(n) && (isTop || pos || !flexParent)) continue;
      if (pos && invisible(n) && !n.children.length && !n.textValue) continue;
      out.push(n);
    }
    return out;
  };
  const roots = toNodes(topLevel, void 0, true);
  const reserved = /* @__PURE__ */ new Map();
  for (const name of importedAnimationNames(roots)) {
    const usable2 = keyframesName(name);
    if (usable2 && usable2 !== name) reserved.set(name, usable2);
  }
  renameImportedAnimations(roots, reserved);
  return { roots, keyframes: [...keyframes.values()], warnings };
}
function foldAbsoluteMargins(s) {
  const sides = [
    ["left", "marginLeft"],
    ["top", "marginTop"],
    ["right", "marginRight"],
    ["bottom", "marginBottom"]
  ];
  const m = s.margin?.split(/\s+/);
  if (m?.length) {
    const [t, r2 = t, b = t, l = r2] = m;
    s.marginTop ??= t;
    s.marginRight ??= r2;
    s.marginBottom ??= b;
    s.marginLeft ??= l;
  }
  for (const [inset, margin] of sides) {
    const mv = s[margin];
    if (!mv || mv === "0" || mv === "0px" || mv === "auto") continue;
    const iv = s[inset];
    if (!iv) continue;
    const a = pxValue(iv);
    const b = pxValue(mv);
    s[inset] = a !== null && b !== null ? `${a + b}px` : `calc(${iv} + ${mv})`;
  }
  if (s.marginLeft === "auto" && s.marginRight === "auto" && s.left !== void 0 && s.right !== void 0 && s.width) {
    s.left = "50%";
    delete s.right;
    if (!s.transform && !s.translate) s.translate = "-50% 0";
  }
  for (const k4 of ["margin", "marginTop", "marginRight", "marginBottom", "marginLeft", "marginBlock", "marginInline"]) delete s[k4];
}
function reorderByStacking(list) {
  if (!list.some((b) => b.node.styles.position === "absolute")) return;
  const level = (b) => {
    if (b.node.styles.position !== "absolute") return 0;
    const z = Number.parseInt(b.node.styles.zIndex ?? "", 10);
    return Number.isFinite(z) ? z < 0 ? -1 : z + 1 : 0.5;
  };
  const indexed = list.map((b, i) => ({ b, i, l: level(b) }));
  indexed.sort((x, y) => x.l - y.l || x.i - y.i);
  for (let k4 = 0; k4 < indexed.length; k4++) list[k4] = indexed[k4].b;
  for (const b of list) if (b.node.styles.position === "absolute") delete b.node.styles.zIndex;
}
function negativeMarginsToGap(list, parentStyles) {
  if (!parentStyles || !/flex/.test(parentStyles.display ?? "") || parentStyles.gap) return;
  const inflow = list.filter((b) => b.node.styles.position !== "absolute");
  if (inflow.length < 2) return;
  const column = (parentStyles.flexDirection ?? "row").startsWith("column");
  const lead = column ? "marginTop" : "marginLeft";
  const values = inflow.slice(1).map((b) => b.node.styles[lead]);
  const v = values[0];
  if (!v || !v.startsWith("-") || !values.every((x) => x === v)) return;
  parentStyles.gap = v;
  for (const b of inflow.slice(1)) delete b.node.styles[lead];
}

// vendor/openpaper-core/src/editing/insert.ts
var CANVAS_STRIP = [
  "bottom",
  "inset",
  "insetBlock",
  "insetInline",
  "left",
  "margin",
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
  "marginBlock",
  "marginInline",
  "maxWidth",
  "minWidth",
  "maxHeight",
  "minHeight",
  "position",
  "right",
  "scale",
  "top",
  "transform",
  "translate"
];
function createRecord(tx, n, parentId, out) {
  if (n.cloneOf) {
    const parent = tx.getNode(parentId);
    const { rootId } = duplicateSubtree(tx, n.cloneOf, parentId, parent.children.length);
    if (Object.keys(n.styles).length) patchStyles(tx, rootId, n.styles);
    tx.updateNode(rootId, (r2) => {
      if (n.labelIsModified) {
        r2.label = n.label;
        r2.labelIsModified = true;
      }
      if (!n.isVisible) r2.isVisible = false;
      if (n.isLocked) r2.isLocked = true;
    });
    for (const rec of subtreeOf(tx, rootId)) out.createdIds.push(rec.id);
    for (const child of n.children) createRecord(tx, child, rootId, out);
    return rootId;
  }
  const id = tx.nextNodeId();
  const record = {
    id,
    component: n.component,
    label: n.label,
    ...n.labelIsModified ? { labelIsModified: true } : {},
    parentId,
    children: [],
    styles: { ...n.styles },
    isVisible: n.isVisible,
    isLocked: n.isLocked
  };
  if (n.textValue !== void 0) record.textValue = n.textValue;
  if (n.textRuns) record.textRuns = cloneRuns(n.textRuns);
  if (n.svg !== void 0) record.svg = n.svg;
  if (n.src !== void 0) record.src = n.src;
  if (n.html !== void 0) record.html = n.html;
  if (n.attrs) record.attrs = { ...n.attrs };
  if (n.props) record.props = structuredClone(n.props);
  tx.putNode(record);
  tx.updateNode(parentId, (p4) => {
    p4.children.push(id);
  });
  out.createdIds.push(id);
  if (n.generate) out.generations.push({ nodeId: id, url: n.generate });
  for (const child of n.children) createRecord(tx, child, id, out);
  return id;
}
function insertImported(tx, roots, targetId, mode, opts = {}) {
  const target = tx.getNode(targetId);
  if (!target) throw new OpError(`Node not found: ${targetId}`);
  const out = { createdIds: [], topLevelIds: [], generations: [] };
  if (opts.keyframes?.list.length) {
    const merged = mergeKeyframes(tx.getKeyframes(), opts.keyframes.list, opts.keyframes.mode);
    if (merged.changed) tx.setKeyframes(merged.keyframes);
    renameImportedAnimations(roots, merged.renames);
  }
  let parent;
  let insertIndex;
  let replaced = null;
  if (mode === "replace") {
    if (target.component === "PageRoot") throw new OpError("Cannot replace a page root node");
    parent = tx.getNode(target.parentId);
    insertIndex = parent.children.indexOf(targetId);
    replaced = target;
    deleteSubtree(tx, targetId);
    parent = tx.getNode(parent.id);
  } else {
    parent = target;
    insertIndex = parent.children.length;
  }
  const isRoot = parent.component === "PageRoot";
  const freeform = isFreeform(parent);
  for (const n of roots) {
    if (isRoot) {
      for (const k4 of CANVAS_STRIP) delete n.styles[k4];
      if (n.styles.width === "100%") n.styles.width = "fit-content";
      if (n.styles.height === "100%") n.styles.height = "fit-content";
      const spot = replaced ? { x: pxValue(replaced.styles.left) ?? 0, y: pxValue(replaced.styles.top) ?? 0 } : opts.placeTopLevel?.(n.styles);
      if (spot) {
        n.styles.left = `${spot.x}px`;
        n.styles.top = `${spot.y}px`;
      }
    } else if (freeform) {
      if (replaced) {
        delete n.styles.position;
        if (replaced.styles.left) n.styles.left = replaced.styles.left;
        if (replaced.styles.top) n.styles.top = replaced.styles.top;
      } else if (n.styles.position === "absolute") {
        delete n.styles.position;
      }
    } else if (replaced?.styles.position === "absolute") {
      Object.assign(n.styles, { position: "absolute", left: replaced.styles.left ?? "0px", top: replaced.styles.top ?? "0px" });
    }
  }
  if (!isRoot && freeform && mode === "insert-children" && roots.some((n) => n.styles.position !== "absolute" && !n.styles.left && !n.styles.top)) {
    tx.updateNode(parent.id, (p4) => {
      p4.styles.display = "flex";
      p4.styles.flexDirection ??= "column";
    });
    for (const childId of parent.children) {
      tx.updateNode(childId, (c2) => {
        c2.styles.position = "absolute";
        c2.styles.left ??= "0px";
        c2.styles.top ??= "0px";
      });
    }
  }
  for (const n of roots) {
    const before = tx.getNode(parent.id).children.length;
    const id = createRecord(tx, n, parent.id, out);
    out.topLevelIds.push(id);
    const after = tx.getNode(parent.id);
    const at = after.children.indexOf(id);
    const desired = insertIndex + out.topLevelIds.length - 1;
    if (at !== desired && at === before) {
      tx.updateNode(parent.id, (p4) => {
        p4.children.splice(at, 1);
        p4.children.splice(Math.min(desired, p4.children.length), 0, id);
      });
    }
  }
  return out;
}

// vendor/openpaper-core/src/editing/placement.ts
var ARTBOARD_PADDING = 80;
var UNKNOWN_SIZE = 1e4;
function intersects(a, b) {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}
function inflate(b, p4) {
  return { minX: b.minX - p4, minY: b.minY - p4, maxX: b.maxX + p4, maxY: b.maxY + p4 };
}
function boxAt(x, y, w, h) {
  return { minX: x, minY: y, maxX: x + w, maxY: y + h };
}
function topLevelBoxes(reader, root, layout, exclude = /* @__PURE__ */ new Set()) {
  const boxes = [];
  for (const id of root.children) {
    if (exclude.has(id)) continue;
    const n = reader.getNode(id);
    if (!n) continue;
    const m = layout?.[id];
    if (m) {
      boxes.push(boxAt(m.worldX, m.worldY, m.width, m.height));
      continue;
    }
    const x = pxValue(n.styles.left ?? "0px");
    const y = pxValue(n.styles.top ?? "0px");
    if (x === null || y === null) continue;
    const w = pxValue(n.styles.width) ?? UNKNOWN_SIZE;
    const h = pxValue(n.styles.height) ?? UNKNOWN_SIZE;
    boxes.push(boxAt(x, y, w, h));
  }
  return boxes;
}
function findFreeSpot(obstacles, w, h, opts = {}) {
  const p4 = opts.padding ?? ARTBOARD_PADDING;
  const free = (x, y) => {
    const target = inflate(boxAt(x, y, w, h), p4);
    return !obstacles.some((o) => intersects(target, o));
  };
  const vp = opts.viewport ?? null;
  const mostlyVisible = (x, y) => {
    if (!vp) return true;
    const ox = Math.min(x + w, vp.maxX) - Math.max(x, vp.minX);
    const oy = Math.min(y + h, vp.maxY) - Math.max(y, vp.minY);
    if (ox <= 0 || oy <= 0) return false;
    return ox >= Math.min(300, w) && oy >= Math.min(300, h) && ox * oy >= 2 / 3 * w * h;
  };
  const ok = (x, y) => free(x, y) && mostlyVisible(x, y);
  const round2 = (pt) => ({ x: Math.round(pt.x), y: Math.round(pt.y) });
  const sortByYX = (a, b) => a.y - b.y || a.x - b.x;
  const rightOf = obstacles.map((o) => ({ x: o.maxX + p4, y: o.minY })).sort(sortByYX);
  const below = obstacles.map((o) => ({ x: o.minX, y: o.maxY + p4 })).sort(sortByYX);
  const anchorCandidates = [];
  if (opts.anchor) {
    const a = opts.anchor;
    const ys = [a.minY, ...obstacles.map((o) => o.maxY + p4), ...obstacles.map((o) => o.minY).filter((y) => y >= a.minY && y <= a.maxY)];
    for (const y of [...new Set(ys)].sort((m, n) => m - n)) anchorCandidates.push({ x: a.maxX + p4, y });
    const xs = [a.minX, ...obstacles.map((o) => o.maxX + p4), ...obstacles.map((o) => o.minX).filter((x) => x >= a.minX && x <= a.maxX)];
    for (const x of [...new Set(xs)].sort((m, n) => m - n)) anchorCandidates.push({ x, y: a.maxY + p4 });
    for (const c2 of anchorCandidates) if (ok(c2.x, c2.y)) return round2(c2);
  }
  if (vp) {
    const inset = { minX: vp.minX + p4, minY: vp.minY + p4, maxX: vp.maxX - p4, maxY: vp.maxY - p4 };
    const fits = w <= inset.maxX - inset.minX && h <= inset.maxY - inset.minY;
    if (fits) {
      if (!obstacles.some((o) => intersects(o, vp))) {
        return round2({ x: (vp.minX + vp.maxX - w) / 2, y: (vp.minY + vp.maxY - h) / 2 });
      }
      const xs = [inset.minX, ...obstacles.map((o) => o.minX), ...obstacles.map((o) => o.maxX + p4)].filter((x) => x >= inset.minX && x + w <= inset.maxX);
      const ys = [inset.minY, ...obstacles.map((o) => o.minY), ...obstacles.map((o) => o.maxY + p4)].filter((y) => y >= inset.minY && y + h <= inset.maxY);
      const columns = [...new Set(xs)].sort((m, n) => m - n);
      const inView = obstacles.filter((o) => intersects(o, vp));
      for (const y of [...new Set(ys)].sort((m, n) => m - n)) {
        const row = inView.filter((o) => o.minY < y + h + p4 && o.maxY > y - p4);
        for (const x of columns) {
          const target = inflate(boxAt(x, y, w, h), p4);
          if (!row.some((o) => intersects(target, o))) return round2({ x, y });
        }
      }
    }
  }
  for (const c2 of [...rightOf, ...below]) if (ok(c2.x, c2.y)) return round2(c2);
  if (!vp) {
    if (!obstacles.length) return { x: 0, y: 0 };
    const union = obstacles.reduce((u, o) => ({
      minX: Math.min(u.minX, o.minX),
      minY: Math.min(u.minY, o.minY),
      maxX: Math.max(u.maxX, o.maxX),
      maxY: Math.max(u.maxY, o.maxY)
    }));
    const right = { x: union.maxX + p4, y: union.minY };
    if (free(right.x, right.y)) return round2(right);
    const bottom = { x: union.minX, y: union.maxY + p4 };
    if (free(bottom.x, bottom.y)) return round2(bottom);
    return round2(right);
  }
  for (const c2 of [...anchorCandidates, ...rightOf, ...below]) {
    if (c2.x >= vp.minX && c2.y >= vp.minY && free(c2.x, c2.y)) return round2(c2);
  }
  return round2({ x: (vp.minX + vp.maxX - w) / 2, y: (vp.minY + vp.maxY - h) / 2 });
}
var FALLBACK_SIZE = { width: 400, height: 300 };
function placer(reader, rootId, opts = {}) {
  const boxes = [];
  const own = /* @__PURE__ */ new Set();
  return {
    spot(w, h, anchor) {
      const root = reader.getNode(rootId);
      const obstacles = [...root ? topLevelBoxes(reader, root, opts.layout ?? null, own) : [], ...boxes];
      const spot = findFreeSpot(obstacles, w, h, { viewport: opts.viewport ?? null, anchor: anchor ?? null });
      boxes.push(boxAt(spot.x, spot.y, w, h));
      return spot;
    },
    placed(id) {
      own.add(id);
    }
  };
}

// vendor/openpaper-core/src/editing/styles.ts
var FAMILIES = {
  padding: ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "paddingBlock", "paddingInline", "paddingBlockStart", "paddingBlockEnd", "paddingInlineStart", "paddingInlineEnd"],
  margin: ["marginTop", "marginRight", "marginBottom", "marginLeft", "marginBlock", "marginInline"],
  gap: ["rowGap", "columnGap"],
  borderRadius: ["borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius"],
  overflow: ["overflowX", "overflowY"],
  inset: ["top", "right", "bottom", "left"],
  border: [
    "borderWidth",
    "borderStyle",
    "borderColor",
    "borderTop",
    "borderRight",
    "borderBottom",
    "borderLeft",
    "borderTopWidth",
    "borderRightWidth",
    "borderBottomWidth",
    "borderLeftWidth",
    "borderTopColor",
    "borderRightColor",
    "borderBottomColor",
    "borderLeftColor",
    "borderTopStyle",
    "borderRightStyle",
    "borderBottomStyle",
    "borderLeftStyle"
  ],
  background: ["backgroundColor", "backgroundImage", "backgroundSize", "backgroundPosition", "backgroundRepeat", "backgroundClip", "backgroundOrigin", "backgroundAttachment"],
  transform: ["translate", "rotate", "scale"],
  whiteSpace: ["whiteSpaceCollapse", "textWrapMode"],
  flex: ["flexGrow", "flexShrink", "flexBasis"],
  font: ["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight"],
  outline: ["outlineWidth", "outlineStyle", "outlineColor"]
};
function applyStyles(tx, nodeId, input) {
  const node = tx.getNode(nodeId);
  if (!node) throw new OpError(`Node not found: ${nodeId}`);
  if (node.component === "PageRoot") throw new OpError("Cannot update styles on a page root node");
  const parent = node.parentId ? tx.getNode(node.parentId) : void 0;
  let ignored = [];
  tx.updateNode(nodeId, (n) => {
    const s = n.styles;
    for (const [prop, raw] of Object.entries(input)) {
      const value = normalizeStyleValue(prop, raw);
      const family = FAMILIES[prop] ?? [];
      for (const k4 of family) delete s[k4];
      delete s[prop];
      if (value !== null && !(prop === "transform" && value === "none")) s[prop] = value;
    }
    const normalized = normalizeNodeStyles(s, { isText: n.component === "Text", isSvg: n.component === "SVG", isReplaced: n.component === "SVG" });
    const removed = stripInertStyles(normalized, parent?.component === "PageRoot" ? FREEFORM_DISPLAY : parent?.styles.display, n.component === "Text");
    ignored = removed.filter((k4) => k4 in input);
    n.styles = normalized;
  });
  const generations = Object.values(input).flatMap((v) => v === null ? [] : cssUrls(String(v)).filter(isGenerationUrl));
  return { ignored, generations };
}

// vendor/openpaper-core/src/editing/layers.ts
var LABEL_MAX = 200;
function nodeOf(tx, id) {
  const node = tx.getNode(id);
  if (!node) throw new OpError(`Node not found: ${id}`);
  return node;
}
function renameLayer(tx, id, name) {
  const node = nodeOf(tx, id);
  const trimmed = name.trim();
  if (!trimmed) return node.label;
  const label = trimmed.length > LABEL_MAX ? `${trimmed.slice(0, LABEL_MAX)}\u2026` : trimmed;
  tx.updateNode(id, (n) => {
    n.label = label;
    n.labelIsModified = true;
  });
  return label;
}
function deleteLayers(tx, ids) {
  for (const id of ids) if (tx.getNode(id)?.component === "PageRoot") throw new OpError("Cannot delete a page root node");
  for (const id of ids) if (tx.getNode(id)) deleteSubtree(tx, id);
}
var ARTBOARD_SIZE = { width: 1440, height: 900 };
function createArtboard(tx, rootId, opts) {
  const w = pxValue(String(opts.styles.width ?? "")) ?? ARTBOARD_SIZE.width;
  const h = pxValue(String(opts.styles.height ?? "")) ?? ARTBOARD_SIZE.height;
  const spot = opts.placer.spot(w, h);
  const id = createSubtree(tx, rootId, { component: "Frame", styles: { display: FREEFORM_DISPLAY, overflow: "clip", width: `${w}px`, height: `${h}px` } }).id;
  opts.placer.placed(id);
  renameLayer(tx, id, opts.name);
  const { left: _left, top: _top, ...rest } = opts.styles;
  const { generations } = applyStyles(tx, id, rest);
  tx.updateNode(id, (n) => {
    n.styles.left = `${spot.x}px`;
    n.styles.top = `${spot.y}px`;
    if (!n.styles.backgroundColor && !n.styles.background && !n.styles.backgroundImage) n.styles.backgroundColor = "#FFFFFF";
  });
  return { id, generations };
}

// vendor/openpaper-core/src/editing/html.ts
function insertHtml(tx, src, target, opts) {
  const targetId = "into" in target ? target.into : target.replace;
  const node = tx.getNode(targetId);
  if (!node) throw new OpError(`Node not found: ${targetId}`);
  if ("replace" in target && node.component === "PageRoot") throw new OpError("Cannot replace a page root node");
  if ("into" in target && !canHaveChildren(node)) throw new OpError(`Node "${displayName(node)}" (${node.component}) cannot have children`);
  let imported;
  try {
    imported = importHtml(src.html, { resolveImage: src.resolveImage, resolveMedia: src.resolveMedia, nodeExists: (id) => !!tx.getNode(id) });
  } catch (error) {
    throw new OpError(`HTML parsing failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const { roots, warnings } = imported;
  const keyframesDefined = imported.keyframes.map((k4) => k4.name);
  if (!roots.length) {
    if (!imported.keyframes.length) throw new OpError(`HTML produced no design nodes${warnings.length ? ` (${warnings.join("; ")})` : ""}`);
    const merged = mergeKeyframes(tx.getKeyframes(), imported.keyframes, opts.keyframes);
    if (merged.changed) tx.setKeyframes(merged.keyframes);
    return { createdIds: [], topLevelIds: [], generations: [], keyframesDefined, warnings };
  }
  const parent = "into" in target ? node : tx.getNode(node.parentId);
  const onCanvas = parent.component === "PageRoot";
  let spots = null;
  if (opts.at && onCanvas) spots = roots.map(() => ({ ...opts.at }));
  else if (opts.at) {
    for (const r2 of roots) Object.assign(r2.styles, isFreeform(parent) ? {} : { position: "absolute" }, { left: `${opts.at.x}px`, top: `${opts.at.y}px` });
  } else if (opts.keepLayout && onCanvas && opts.placer) {
    const boxes = roots.map((r2) => ({
      x: pxValue(r2.styles.left) ?? 0,
      y: pxValue(r2.styles.top) ?? 0,
      w: pxValue(r2.styles.width) ?? FALLBACK_SIZE.width,
      h: pxValue(r2.styles.height) ?? FALLBACK_SIZE.height
    }));
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const spot = opts.placer.spot(Math.max(...boxes.map((b) => b.x + b.w)) - minX, Math.max(...boxes.map((b) => b.y + b.h)) - minY);
    spots = boxes.map((b) => ({ x: spot.x + b.x - minX, y: spot.y + b.y - minY }));
  }
  const placer2 = opts.placer;
  const result = insertImported(tx, roots, targetId, "into" in target ? "insert-children" : "replace", {
    placeTopLevel: spots ? () => spots.shift() : placer2 ? (styles) => placer2.spot(pxValue(styles.width) ?? FALLBACK_SIZE.width, pxValue(styles.height) ?? FALLBACK_SIZE.height) : void 0,
    keyframes: { list: imported.keyframes, mode: opts.keyframes }
  });
  if ("into" in target && target.index !== void 0) result.topLevelIds.forEach((id, i) => moveNode(tx, id, parent.id, target.index + i));
  return { ...result, keyframesDefined, warnings };
}
function appendToSvg(tx, nodeId, markup2) {
  const node = tx.getNode(nodeId);
  if (!node) throw new OpError(`Node not found: ${nodeId}`);
  if (node.component !== "SVG") throw new OpError(`Node "${displayName(node)}" is a ${node.component}, not an SVG layer`);
  const keyframes = [];
  tx.updateNode(nodeId, (n) => {
    const drawing = n.svg ?? '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    n.svg = cleanSvgMarkup(drawing.replace(/<\/svg>\s*$/i, `${markup2}</svg>`), keyframes);
  });
  const merged = mergeKeyframes(tx.getKeyframes(), keyframes, "replace");
  if (merged.changed) tx.setKeyframes(merged.keyframes);
}

// vendor/openpaper-core/src/editing/tokens.ts
var SIZE_TYPES = /* @__PURE__ */ new Set(["breakpoint", "container", "fontSize", "letterSpacing", "lineHeight", "radius", "spacing"]);
var PX_TYPES = /* @__PURE__ */ new Set(["breakpoint", "container", "fontSize", "letterSpacing", "radius", "spacing"]);
var NUMERIC = /^-?\d*\.?\d+$/;
var ALIAS = /^\s*var\(\s*(--[A-Za-z0-9_-]+)\s*\)\s*$/;
function tokenName(name) {
  return name.trim().replace(/^--/, "");
}
function parseTokenValue(type, raw, all, selfName) {
  const invalid = () => new OpError(`Invalid value "${raw}" for token type "${type}".`);
  if (typeof raw === "string") {
    const alias = ALIAS.exec(raw);
    if (alias) {
      const target = all.find((t) => tokenCssName(t) === alias[1]);
      if (!target) throw invalid();
      const compatible = target.type === type || SIZE_TYPES.has(type) && /^-?\d*\.?\d+px$/.test(resolveTokenValue(target.value, all));
      if (!compatible) throw invalid();
      if (selfName) {
        let cursor = target;
        for (let guard = 0; cursor && guard < 64; guard++) {
          if (tokenCssName(cursor) === selfName) throw new OpError(`Circular token reference "${raw}".`);
          const nextName = ALIAS.exec(cursor.value)?.[1];
          cursor = nextName ? all.find((t) => tokenCssName(t) === nextName) : void 0;
        }
      }
      return `var(${alias[1]})`;
    }
  }
  const s = String(raw).trim();
  if (/[<>{};]/.test(s)) throw invalid();
  switch (type) {
    case "color":
      if (parse_default(s)) return s;
      throw invalid();
    case "fontWeight":
      if (NUMERIC.test(s)) return String(Number(s));
      break;
    case "lineHeight":
      if (typeof raw === "number" || NUMERIC.test(s)) return `${Math.round(Number(s) * 100 * 1e3) / 1e3}%`;
      break;
    case "opacity": {
      let n = null;
      if (typeof raw === "number" || NUMERIC.test(s)) n = Number(s);
      else if (/^-?\d*\.?\d+%$/.test(s)) n = Number(s.slice(0, -1)) / 100;
      if (n === null || !Number.isFinite(n)) throw invalid();
      return `${Math.round(Math.min(1, Math.max(0, n)) * 100 * 1e3) / 1e3}%`;
    }
    default:
      if (PX_TYPES.has(type) && (typeof raw === "number" || NUMERIC.test(s))) return `${Number(s)}px`;
  }
  if (!s) throw invalid();
  return s;
}
function rewriteRefs(tx, tokens, from, to) {
  const re = new RegExp(`var\\(\\s*${from.replace(/[-]/g, "\\-")}\\s*(?:,[^)]*)?\\)`, "g");
  for (const node of [...tx.allNodes()]) {
    let changed = false;
    const styles = { ...node.styles };
    for (const [k4, v] of Object.entries(styles)) {
      if (!v.includes(from)) continue;
      const next = v.replace(re, (m) => to(m));
      if (next !== v) {
        styles[k4] = next;
        changed = true;
      }
    }
    const svg = node.svg?.includes(from) ? node.svg.replace(re, (m) => to(m)) : node.svg;
    if (changed || svg !== node.svg) {
      tx.updateNode(node.id, (n) => {
        n.styles = styles;
        if (svg !== void 0) n.svg = svg === node.svg ? svg : cleanSvgMarkup(svg);
      });
    }
  }
  return tokens.map((t) => t.value.includes(from) ? { ...t, value: t.value.replace(re, (m) => to(m)) } : t);
}
function createToken(tx, input) {
  const tokens = [...tx.getTokens()];
  const name = tokenName(input.name);
  if (!name) throw new OpError("A token needs a name.");
  const cssName = tokenCssName({ name });
  const value = parseTokenValue(input.type, input.value, tokens, cssName);
  const same = tokens.find((t) => tokenCssName(t) === cssName);
  if (same) {
    if (same.type === input.type && same.value === value) return same;
    throw new OpError(`${cssName} already exists: change its value instead.`);
  }
  const token = { id: nextTokenId(tokens), type: input.type, name, value };
  let at = tokens.length;
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (tokens[i].type === input.type) {
      at = i + 1;
      break;
    }
  }
  tokens.splice(at, 0, token);
  tx.setTokens(tokens);
  return token;
}
function updateToken(tx, cssName, patch) {
  let tokens = [...tx.getTokens()];
  const token = tokens.find((t) => tokenCssName(t) === cssName);
  if (!token) throw new OpError(`Token not found: "${cssName}". No token has that CSS variable name.`);
  let next = { ...token };
  if (patch.value !== void 0) next.value = parseTokenValue(token.type, patch.value, tokens, cssName);
  if (patch.newName !== void 0) {
    const name = tokenName(patch.newName);
    if (!name) throw new OpError("A token needs a name.");
    next = { ...next, name };
    const newCss = tokenCssName(next);
    if (newCss !== cssName) {
      if (tokens.some((t) => t.id !== token.id && tokenCssName(t) === newCss)) throw new OpError(`${newCss} already exists.`);
      tokens = rewriteRefs(tx, tokens, cssName, (m) => m.replace(cssName, newCss));
    }
  }
  tokens = tokens.map((t) => t.id === token.id ? next : t);
  tx.setTokens(tokens);
  return next;
}

// vendor/openpaper-core/src/query/info.ts
var LIMITS = {
  artboards: 100,
  selection: 100,
  children: 100,
  treeNodes: 1e3,
  findNodes: 200,
  resources: 50,
  resourcesMax: 200,
  commentThreads: 50
};
var TRANSFORM_KEYS = ["transform", "translate", "rotate", "scale"];
function explicitOffset(reader, node) {
  const parent = node.parentId ? reader.getNode(node.parentId) : void 0;
  if (!parent || !isFreeform(parent)) {
    if (!(node.styles.position === "absolute" && parent)) return null;
  }
  if (TRANSFORM_KEYS.some((k4) => node.styles[k4] && node.styles[k4] !== "none")) return null;
  const isTop = parent?.component === "PageRoot";
  const left = pxValue(node.styles.left ?? (isTop ? "0px" : void 0));
  const top = pxValue(node.styles.top ?? (isTop ? "0px" : void 0));
  if (left === null || top === null) return null;
  return { x: left, y: top };
}
function worldOrigin(reader, node, layout) {
  if (node.component === "PageRoot") return { x: 0, y: 0 };
  const measured = layout?.[node.id];
  if (measured) return { x: measured.worldX, y: measured.worldY };
  const own = explicitOffset(reader, node);
  if (!own) return null;
  const parent = node.parentId ? reader.getNode(node.parentId) : void 0;
  if (!parent) return null;
  const base = worldOrigin(reader, parent, layout);
  return base ? { x: base.x + own.x, y: base.y + own.y } : null;
}
function positionOf(reader, node, layout) {
  const measured = layout?.[node.id];
  const own = explicitOffset(reader, node);
  if (measured) {
    return {
      worldX: measured.worldX,
      worldY: measured.worldY,
      x: own ? own.x : measured.x,
      y: own ? own.y : measured.y
    };
  }
  if (!own) return { worldX: null, worldY: null, x: null, y: null };
  const world = worldOrigin(reader, node, layout);
  return { worldX: world?.x ?? null, worldY: world?.y ?? null, x: own.x, y: own.y };
}
function sizeOf(node, layout) {
  const m = layout?.[node.id];
  const width = m ? m.width : pxValue(node.styles.width) ?? 0;
  const height = m ? m.height : pxValue(node.styles.height) ?? 0;
  return { width: width || null, height: height || null };
}
function fontFamiliesUsed(reader) {
  const seen2 = /* @__PURE__ */ new Set();
  for (const node of reader.allNodes()) {
    const ff = node.styles.fontFamily;
    if (!ff) continue;
    const first = ff.split(",")[0].trim().replace(/^["']|["']$/g, "");
    if (first && !first.startsWith("var(")) seen2.add(first);
  }
  return [...seen2];
}
function describePageList(reader, activePageId) {
  return reader.getPageList().map((item) => {
    if (item.type === "divider") return { type: "divider", id: item.id };
    const page = reader.getPage(item.id);
    return { type: "page", id: item.id, name: page?.name ?? "", icon: page?.icon ?? null, isActive: item.id === activePageId };
  });
}
function basicInfo(reader, opts) {
  const page = reader.getPage(opts.pageId);
  const root = reader.getNode(page.rootId);
  const artboards = childrenOf(reader, root).filter((n) => isArtboard(reader, n));
  const shown = artboards.slice(0, LIMITS.artboards);
  const out = {
    fileName: reader.fileName,
    pageName: page.name,
    pageId: page.id,
    url: opts.url,
    rootNodeId: root.id,
    nodeCount: descendantsBfs(reader, root).length + 1,
    artboardCount: artboards.length,
    artboards: shown.map((n) => {
      const size = sizeOf(n, opts.layout);
      const pos = positionOf(reader, n, opts.layout);
      return {
        id: n.id,
        name: displayName(n),
        childCount: n.children.length,
        width: size.width,
        height: size.height,
        worldX: pos.worldX,
        worldY: pos.worldY
      };
    })
  };
  if (artboards.length > LIMITS.artboards) {
    out.truncated = true;
    out.truncatedMessage = `Showing first ${LIMITS.artboards} of ${artboards.length} artboards`;
  }
  out.pages = describePageList(reader, opts.activePageId);
  out.fontFamilies = fontFamiliesUsed(reader);
  out.tokens = { items: filterTokens(reader.getTokens()).map((t) => ({ name: tokenCssName(t), value: t.value })) };
  const keyframes = reader.getKeyframes();
  if (keyframes.length) out.keyframes = keyframes.map((k4) => k4.name);
  return out;
}
function treeSummary(reader, root, depthInput, layout) {
  const depth = Math.min(10, Math.max(1, depthInput ?? 3));
  const lines = [];
  let visited = 0;
  let truncated = false;
  const fmt = (n) => n ? String(Math.round(n)) : "?";
  const visit = (node, level) => {
    if (truncated) return;
    visited++;
    if (visited > LIMITS.treeNodes) {
      truncated = true;
      return;
    }
    const indent = "  ".repeat(level);
    const size = sizeOf(node, layout);
    const text2 = node.component === "Text" && node.textValue ? ` "${node.textValue.slice(0, 60)}"` : "";
    const hidden = node.isVisible ? "" : " [hidden]";
    lines.push(`${indent}${node.component} "${displayName(node)}" (${node.id}) ${fmt(size.width)}\xD7${fmt(size.height)}${text2}${hidden}`);
    const kids = childrenOf(reader, node);
    if (!kids.length) return;
    if (level >= depth) {
      lines.push(`${indent}  ... ${kids.length} children`);
      return;
    }
    for (const kid of kids) visit(kid, level + 1);
  };
  visit(root, 0);
  const out = { summary: lines.join("\n"), nodeId: root.id, depth };
  if (truncated) {
    out.truncated = true;
    out.truncatedMessage = `Output truncated at ${LIMITS.treeNodes} nodes`;
  }
  return out;
}

// vendor/openpaper-core/src/figma/decode.ts
var import_kiwi_schema = __toESM(require_kiwi(), 1);

// vendor/openpaper-core/src/animation/lottie.ts
var MAX_ENTRY_BYTES = 50 * 1024 * 1024;
var MAX_TOTAL_BYTES = 100 * 1024 * 1024;

// src/lib/design/boards.ts
var BOARDS_FILE = "studio/boards.json";
var OPTION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
var MAX_OPTIONS = 60;
function cleanOptions(raw) {
  if (raw === void 0 || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error("options must be an array.");
  if (raw.length > MAX_OPTIONS) throw new Error(`At most ${MAX_OPTIONS} options per board.`);
  const seen2 = /* @__PURE__ */ new Set();
  return raw.map((item) => {
    const id = String(item?.id ?? "").trim();
    const label = String(item?.label ?? "").trim();
    if (!OPTION_ID.test(id)) throw new Error(`Invalid option id "${id}": use letters, digits, "-" and "_".`);
    if (seen2.has(id)) throw new Error(`Option id "${id}" is used twice.`);
    seen2.add(id);
    if (!label) throw new Error(`Option "${id}" needs a label the user can read.`);
    if (item.type !== "choice") {
      if (item.value !== void 0 && typeof item.value !== "boolean") throw new Error(`Option "${id}" is a toggle: value must be true or false.`);
      return { id, label, type: "toggle", value: item.value === true };
    }
    const choices = (Array.isArray(item.choices) ? item.choices : []).map((choice) => {
      const record = typeof choice === "object" && choice !== null ? choice : { value: choice };
      const value2 = String(record.value ?? "").trim();
      return { value: value2, label: String(record.label ?? value2).trim() || value2 };
    });
    if (choices.length < 2 || choices.some((c2) => !c2.value)) throw new Error(`Option "${id}" is a choice: give at least two choices.`);
    const value = item.value === void 0 ? choices[0].value : String(item.value);
    if (!choices.some((c2) => c2.value === value)) throw new Error(`Option "${id}": "${value}" isn't one of its choices.`);
    return { id, label, type: "choice", value, choices };
  });
}
function defaultValues(options) {
  return Object.fromEntries(options.map((o) => [o.id, o.value]));
}
function acceptedValues(options, values) {
  const out = defaultValues(options);
  for (const option of options) {
    const value = values?.[option.id];
    if (option.type === "toggle" ? typeof value === "boolean" : option.choices?.some((c2) => c2.value === value)) out[option.id] = value;
  }
  return out;
}
function parseBoards(text2) {
  if (!text2) return {};
  try {
    const raw = JSON.parse(text2);
    return raw.boards && typeof raw.boards === "object" ? raw.boards : {};
  } catch {
    return {};
  }
}
function boardsText(meta, alive) {
  const entries = Object.entries(meta).filter(([id, m]) => alive(id) && (m.note || m.group || m.options?.length)).sort(([a], [b]) => a < b ? -1 : 1);
  return entries.length ? JSON.stringify({ boards: Object.fromEntries(entries) }, null, 2) + "\n" : null;
}
var OPTIONS_MESSAGE = "studio-design-options";
var OPTIONS_SET_MESSAGE = "studio-design-set";
function optionsRuntime(defs, messageType, setType) {
  const values = {};
  const listeners = [];
  for (const def2 of defs) values[def2.id] = def2.value;
  const all = () => Object.assign({}, values);
  const accepts = (id, value) => {
    const def2 = defs.find((d) => d.id === id);
    return !!def2 && (def2.type === "toggle" ? typeof value === "boolean" : (def2.choices || []).some((c2) => c2.value === value));
  };
  const controls = (id) => Array.from(document.querySelectorAll("[data-option]")).filter((el) => el.getAttribute("data-option") === id);
  const paint = (id) => {
    const value = values[id];
    for (const el of controls(id)) {
      if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = value === true;
      else if (el instanceof HTMLInputElement && el.type === "radio") el.checked = el.value === String(value);
      else if (el instanceof HTMLSelectElement) el.value = String(value);
      else {
        const own = el.getAttribute("data-value");
        const on = String(own === null ? value === true : own === String(value));
        const role = el.getAttribute("role");
        el.setAttribute(role === "switch" || role === "checkbox" || role === "radio" ? "aria-checked" : "aria-pressed", on);
      }
    }
  };
  const publish = (ready) => window.parent.postMessage({ type: messageType, values: all(), ready: ready === true }, "*");
  const set = (id, value) => {
    if (!accepts(id, value)) {
      console.warn("studioOptions: unknown option or value", id, value);
      return;
    }
    if (values[id] === value) return paint(id);
    values[id] = value;
    paint(id);
    for (const listener of listeners) listener(id, values[id], all());
    publish();
  };
  const wired = () => defs.filter((d) => listeners.length > 0 || controls(d.id).length > 0).map((d) => d.id);
  window.studioOptions = {
    get: (id) => id === void 0 ? all() : values[id],
    set,
    onChange: (listener) => void listeners.push(listener),
    wired
  };
  const native = (el) => el instanceof HTMLInputElement || el instanceof HTMLSelectElement;
  const controlOf = (event) => event.target instanceof Element ? event.target.closest("[data-option]") : null;
  document.addEventListener("change", (event) => {
    const el = controlOf(event);
    if (!el || !native(el)) return;
    const id = el.getAttribute("data-option");
    if (el instanceof HTMLInputElement && el.type === "checkbox") set(id, el.checked);
    else set(id, el.value);
  });
  let before;
  document.addEventListener("click", (event) => before = values[controlOf(event)?.getAttribute("data-option") ?? ""], true);
  document.addEventListener("click", (event) => {
    const el = controlOf(event);
    if (!el || native(el) || el.tagName === "LABEL") return;
    const id = el.getAttribute("data-option");
    if (values[id] !== before) return;
    const own = el.getAttribute("data-value");
    set(id, own === null ? values[id] !== true : own);
  });
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || !event.data || event.data.type !== setType) return;
    for (const [id, value] of Object.entries(event.data.values || {})) set(id, value);
  });
  const start = () => {
    for (const def2 of defs) paint(def2.id);
    new MutationObserver((records) => {
      if (records.some((r2) => r2.addedNodes.length)) for (const def2 of defs) paint(def2.id);
    }).observe(document.documentElement, { childList: true, subtree: true });
    publish(true);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}
var PARTS_MESSAGE = "studio-design-parts";
function partsRuntime(messageType) {
  let targets = [];
  let last2 = "";
  const report = () => {
    const parts = targets.map(({ id, element }) => {
      const box = element.getBoundingClientRect();
      return { id, x: box.left + window.scrollX, y: box.top + window.scrollY, w: box.width, h: box.height };
    });
    const text2 = JSON.stringify(parts);
    if (text2 === last2) return;
    last2 = text2;
    window.parent.postMessage({ type: messageType, parts }, "*");
  };
  const start = () => {
    const walker = document.createTreeWalker(document, NodeFilter.SHOW_COMMENT);
    targets = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const match = /^\s*part:([a-z0-9-]+)/.exec(node.nodeValue || "");
      if (match && node.parentElement) targets.push({ id: match[1], element: node.parentElement });
    }
    const observer = new ResizeObserver(report);
    observer.observe(document.documentElement);
    if (document.body) observer.observe(document.body);
    for (const target of targets) observer.observe(target.element);
    report();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
  window.addEventListener("load", report);
  window.addEventListener("resize", report);
}
var KEY_MESSAGE = "studio-design-key";
var KEY_OWNERS = [
  "input",
  "textarea",
  "select",
  '[contenteditable]:not([contenteditable="false"])',
  "dialog[open]",
  ...["combobox", "dialog", "grid", "gridcell", "listbox", "menu", "menubar", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "radio", "radiogroup", "searchbox", "slider", "spinbutton", "tab", "tablist", "textbox", "toolbar", "tree", "treeitem"].map((role) => `[role="${role}"]`)
].join(", ");
function boardKey(event, owners) {
  if (event.metaKey || event.altKey || event.shiftKey) return null;
  if (event.ctrlKey) return event.key === "PageUp" ? "previous" : event.key === "PageDown" ? "next" : null;
  const key = event.key === "ArrowLeft" ? "previous" : event.key === "ArrowRight" ? "next" : event.key === "Escape" ? "grid" : null;
  const target = event.target;
  return !key || event.defaultPrevented || target?.closest?.(owners) ? null : key;
}
function keysRuntime(decide, owners, messageType) {
  const send = (key) => window.parent.postMessage({ type: messageType, key }, "*");
  window.addEventListener("keydown", (event) => {
    const key = event.ctrlKey ? decide(event, owners) : null;
    if (!key) return;
    event.preventDefault();
    send(key);
  }, true);
  window.addEventListener("keydown", (event) => {
    const key = event.ctrlKey ? null : decide(event, owners);
    if (key) setTimeout(() => {
      if (!event.defaultPrevented) send(key);
    }, 0);
  });
}
var inline = (fn5) => fn5.toString().replace(/^\s*\/\/.*$/gm, "").replace(/\n\s*/g, " ");
function partsScript() {
  return `<script>(${inline(partsRuntime)})(${JSON.stringify(PARTS_MESSAGE)});</script>`;
}
function keysScript() {
  const data = JSON.stringify(KEY_OWNERS).replace(/</g, "\\u003c");
  return `<script>(${inline(keysRuntime)})(${inline(boardKey)},${data},${JSON.stringify(KEY_MESSAGE)});</script>`;
}
function optionsScript(options, values) {
  const defs = options.map((o) => ({ ...o, value: values?.[o.id] ?? o.value }));
  const data = JSON.stringify(defs).replace(/</g, "\\u003c");
  return `<script>(${inline(optionsRuntime)})(${data},${JSON.stringify(OPTIONS_MESSAGE)},${JSON.stringify(OPTIONS_SET_MESSAGE)});</script>`;
}

// src/lib/design/parts.ts
var TOKEN = /<!--|<(\/?)([a-zA-Z][^\s/>]*)(?:=\s*"[^"]*"|=\s*'[^']*'|=(?!\s*["'])|[^>=])*>/g;
var RAW = /* @__PURE__ */ new Set(["script", "style", "textarea", "title", "iframe", "xmp", "noembed", "noframes"]);
var OPEN = /^\s*part:([a-z0-9-]{1,32})(?:\s+([\s\S]*?))?\s*$/;
var CLOSE = /^\s*\/part:([a-z0-9-]{1,32})\s*$/;
var MARKER = /^\s*\/?part:/;
function* markup(html) {
  const token = new RegExp(TOKEN);
  let templates = 0;
  for (let match = token.exec(html); match; match = token.exec(html)) {
    if (match[0] === "<!--") {
      const close = html.indexOf("-->", match.index + 4);
      if (close < 0) return;
      token.lastIndex = close + 3;
      if (!templates) yield { kind: "comment", start: match.index, end: close + 3, body: html.slice(match.index + 4, close) };
      continue;
    }
    const name = match[2].toLowerCase();
    if (name === "template") {
      templates = Math.max(0, templates + (match[1] ? -1 : 1));
      continue;
    }
    if (match[1]) continue;
    if (!templates) yield { kind: "tag", name, end: token.lastIndex };
    if (!RAW.has(name)) continue;
    const closing = new RegExp(`</${name}(?=[\\s/>])[^>]*>`, "gi");
    closing.lastIndex = token.lastIndex;
    if (!closing.exec(html)) return;
    token.lastIndex = closing.lastIndex;
  }
}
function headStart(html) {
  let root = null;
  for (const node of markup(html)) {
    if (node.kind !== "tag") continue;
    if (node.name === "head") return node.end;
    if (node.name === "html") root = node.end;
    else break;
  }
  return root ?? /^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(html)?.[0].length ?? 0;
}
function scan(html) {
  const spans = [];
  const problems = [];
  const ids = /* @__PURE__ */ new Set();
  let open = null;
  let markers = 0;
  if (!html.includes("part:")) return { spans, problems, markers };
  for (const node of markup(html)) {
    if (node.kind !== "comment" || !MARKER.test(node.body)) continue;
    markers++;
    const start = OPEN.exec(node.body);
    const end = CLOSE.exec(node.body);
    if (start) {
      const id = start[1];
      if (open) problems.push(`part "${id}" starts inside part "${open.id}": parts cannot be nested`);
      else if (ids.has(id)) problems.push(`part "${id}" appears twice`);
      else {
        open = { id, label: start[2] ?? "", start: node.end };
        ids.add(id);
      }
    } else if (end) {
      if (open?.id === end[1]) {
        spans.push({ ...open, end: node.start });
        open = null;
      } else problems.push(`closing marker of part "${end[1]}" without its opening one`);
    } else problems.push(`invalid part marker "<!--${node.body}-->": ids are [a-z0-9-], at most 32`);
  }
  if (open) problems.push(`part "${open.id}" is not closed`);
  return { spans, problems, markers };
}
function listParts(html) {
  return scan(html).spans.map(({ id, label, start, end }) => ({ id, label, done: html.slice(start, end).trim() !== "" }));
}
function partContents(html) {
  return new Map(scan(html).spans.map(({ id, start, end }) => [id, html.slice(start, end)]));
}
function partProblems(html) {
  return scan(html).problems;
}
function hasPartMarkers(html) {
  return scan(html).markers > 0;
}
function replacePart(html, id, content) {
  const span = scan(html).spans.find((s) => s.id === id);
  if (!span) throw new Error(`There is no part "${id}".`);
  return html.slice(0, span.start) + content + html.slice(span.end);
}
function withoutParts(html) {
  let out = "";
  let done = 0;
  for (const { start, end } of scan(html).spans) {
    out += html.slice(done, start);
    done = end;
  }
  return out + html.slice(done);
}

// src/lib/design/navigation.ts
var NAV_MESSAGE = "studio-design-nav";
var SPACE_OWNERS = `${KEY_OWNERS}, a[href], audio, video`;
var BOARD_SPACE_OWNERS = `${SPACE_OWNERS}, button, summary, [role="button"], [role="switch"], [role="checkbox"]`;
function wheelFactor(deltaY, ctrlKey) {
  const size = Math.abs(deltaY);
  const step = ctrlKey ? Math.min(size * 0.01, 0.12) : 0.12 * (1 - Math.exp(-size / 40));
  return Math.exp(-Math.sign(deltaY) * step);
}
function zoomKey(event) {
  if (event.altKey || !(event.ctrlKey || event.metaKey)) return null;
  if (event.key === "+" || event.key === "=" && !event.shiftKey) return "in";
  if (event.key === "-") return "out";
  return event.key === "0" ? "toggle" : null;
}
function navigationRuntime(factor2, command, owners, type) {
  const send = (message) => window.parent.postMessage({ type, ...message }, "*");
  window.addEventListener("wheel", (event) => {
    if (event.defaultPrevented || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    send({ zoom: factor2(event.deltaY, event.ctrlKey), x: event.clientX, y: event.clientY });
  }, { passive: false });
  let pinch = 1;
  window.addEventListener("gesturestart", (event) => {
    pinch = 1;
    event.preventDefault();
  });
  window.addEventListener("gesturechange", (raw) => {
    const event = raw;
    if (event.defaultPrevented) return;
    event.preventDefault();
    send({ zoom: event.scale / pinch, x: event.clientX, y: event.clientY });
    pinch = event.scale;
  });
  window.addEventListener("keydown", (event) => {
    const found = command(event);
    if (!found) return;
    event.preventDefault();
    send({ command: found });
  }, true);
  let held = false;
  const release = () => {
    if (held) send({ grab: false });
    held = false;
  };
  window.addEventListener("keydown", (event) => {
    if (event.key !== " " || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.target instanceof Element && event.target.closest(owners)) return;
    event.preventDefault();
    if (!held) send({ grab: true });
    held = true;
  });
  window.addEventListener("keyup", (event) => {
    if (event.key === " ") release();
  });
  window.addEventListener("blur", release);
  let last2 = null;
  const middle = (event) => event.button === 1 && !event.defaultPrevented && !(event.target instanceof Element && event.target.closest("a[href]"));
  window.addEventListener("mousedown", (event) => {
    if (middle(event)) event.preventDefault();
  });
  window.addEventListener("pointerdown", (event) => {
    if (!middle(event)) return;
    last2 = { x: event.screenX, y: event.screenY };
    document.documentElement.setPointerCapture(event.pointerId);
  });
  window.addEventListener("pointermove", (event) => {
    if (!last2) return;
    send({ panX: event.screenX - last2.x, panY: event.screenY - last2.y });
    last2 = { x: event.screenX, y: event.screenY };
  });
  const stop = () => last2 = null;
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}
function navigationScript() {
  const owners = JSON.stringify(BOARD_SPACE_OWNERS).replace(/</g, "\\u003c");
  return `<script>(${inline(navigationRuntime)})(${inline(wheelFactor)},${inline(zoomKey)},${owners},${JSON.stringify(NAV_MESSAGE)});</script>`;
}

// src/lib/design/tokens.ts
var STYLE_ELEMENT = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi;
var ROOT_BLOCK = /(^|[};])((?:\s|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/)*)(:root|html)(\s*)\{([^{}]*)\}/g;
var DECLARATION = /(--[A-Za-z0-9_-]+)\s*:\s*([^;]+);?/g;
var PX = /^-?\d*\.?\d+px$/;
function tokenType(name, value) {
  const lower = name.toLowerCase();
  if (/^var\(--[A-Za-z0-9_-]+\)$/.test(value)) return null;
  if (/radius/.test(lower) && PX.test(value)) return "radius";
  if (/(font|family)/.test(lower) && /[a-z]/i.test(value) && !PX.test(value) && !/^\d/.test(value)) return "fontFamily";
  if (/(space|gap|pad|size)/.test(lower) && PX.test(value)) return "spacing";
  return "color";
}
function liftRootTokens(tx, html) {
  const lifted = [];
  const known = () => new Map(tx.getTokens().map((t) => [`--${t.name}`, t]));
  const tryLift = (name, raw) => {
    const value = raw.trim();
    const alias = /^var\((--[A-Za-z0-9_-]+)\)$/.exec(value);
    const type = alias ? known().get(alias[1])?.type ?? null : tokenType(name, value);
    if (!type) return false;
    try {
      const existing = known().get(name);
      if (existing) {
        if (existing.value !== value) updateToken(tx, name, { value });
      } else {
        createToken(tx, { type, name, value });
      }
      lifted.push(name);
      return true;
    } catch (error) {
      if (error instanceof OpError) return false;
      throw error;
    }
  };
  const out = html.replace(STYLE_ELEMENT, (_m, open, css, close) => {
    const next = css.replace(ROOT_BLOCK, (_b, before, gap, selector, gap2, body) => {
      const rest = body.replace(DECLARATION, (decl, name, value) => tryLift(name, value) ? "" : decl);
      return `${before}${gap}${selector}${gap2}{${rest}}`;
    });
    return `${open}${next}${close}`;
  });
  return { html: out, lifted };
}

// src/lib/design/document.ts
var DEFAULT_CANVAS_COLOR = "#F5F5F5";
var STUDIO_RENDER = { resolveUrl: (src) => src };
function newDesign(name) {
  return createDocument({ name });
}
function pageRootId(doc, pageId = firstPageId(doc)) {
  const page = pageId ? doc.pages[pageId] : void 0;
  if (!page) throw new Error("This design has no pages.");
  return page.rootId;
}
function importPrototype(doc, html, opts) {
  const tx = new Transaction(doc);
  const rootId = pageRootId(doc);
  const tokens = liftRootTokens(tx, html);
  const root = parseStyledFragment(tokens.html).rootStyles;
  const background = opts.background ?? root.backgroundColor ?? root.background;
  const board = createArtboard(tx, rootId, {
    name: opts.name,
    styles: { width: `${opts.width}px`, height: `${opts.height}px`, ...background ? { background } : {} },
    placer: placer(tx, rootId)
  });
  const result = insertHtml(tx, { html: tokens.html }, { into: board.id }, { keyframes: "replace" });
  return {
    doc: tx.commit().doc,
    artboardId: board.id,
    createdIds: result.createdIds,
    warnings: result.warnings,
    keyframesDefined: result.keyframesDefined,
    tokensDefined: tokens.lifted
  };
}
function writeHtml(doc, args) {
  const target = doc.nodes[args.targetNodeId];
  if (!target) throw new Error(`Node not found: ${args.targetNodeId}`);
  const tx = new Transaction(doc);
  if (args.mode === "insert-children" && target.component === "SVG") {
    appendToSvg(tx, args.targetNodeId, args.html);
    return { doc: tx.commit().doc, data: { createdNodes: [] } };
  }
  const root = pageRootOfNode(tx, args.targetNodeId);
  const tokens = liftRootTokens(tx, args.html);
  const result = insertHtml(tx, { html: tokens.html }, args.mode === "replace" ? { replace: args.targetNodeId } : { into: args.targetNodeId }, {
    keyframes: "replace",
    placer: root ? placer(tx, root.id) : void 0
  });
  let after = tx.commit().doc;
  if (args.mode === "replace" && result.topLevelIds.length === 1) {
    const fresh = result.topLevelIds[0];
    after = withNodeId(after, fresh, args.targetNodeId);
    result.createdIds = result.createdIds.map((id) => id === fresh ? args.targetNodeId : id);
  }
  const reader = readerOf(after);
  const createdNodes = result.createdIds.map((id) => after.nodes[id]).filter((n) => !!n).map((n) => ({ id: n.id, name: displayName(n), component: n.component, ...positionOf(reader, n, null) }));
  return {
    doc: after,
    data: {
      createdNodes,
      ...result.keyframesDefined.length ? { keyframesDefined: result.keyframesDefined } : {},
      ...tokens.lifted.length ? { tokensDefined: tokens.lifted } : {},
      ...result.warnings.length ? { warnings: result.warnings } : {}
    }
  };
}
function withNodeId(doc, from, to) {
  const node = doc.nodes[from];
  if (!node || from === to || doc.nodes[to]) return doc;
  const { [from]: _old, ...nodes } = doc.nodes;
  nodes[to] = { ...node, id: to };
  for (const child of node.children) if (nodes[child]) nodes[child] = { ...nodes[child], parentId: to };
  const parent = node.parentId ? nodes[node.parentId] : void 0;
  if (parent) nodes[parent.id] = { ...parent, children: parent.children.map((id) => id === from ? to : id) };
  return { ...doc, nodes };
}
function wholePage(html) {
  return /^\s*(<!doctype|<html[\s>])/i.test(html) ? html.trim() : `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0">${html}</body></html>`;
}
function putBoard(doc, input) {
  const rootId = pageRootId(doc);
  const boards = doc.nodes[rootId].children;
  if (input.id && !boards.includes(input.id)) throw new Error(`Board not found: ${input.id}`);
  const old = input.id ?? boards.find((id2) => displayName(doc.nodes[id2]) === input.name);
  let next;
  let id;
  let warnings = [];
  if (input.interactive) {
    const made = writeHtml(doc, {
      targetNodeId: rootId,
      mode: "insert-children",
      html: `<x-embed style="width:${input.width}px;height:${input.height}px">.</x-embed>`
    });
    id = made.data.createdNodes[0].id;
    const tx2 = new Transaction(made.doc);
    renameLayer(tx2, id, input.name);
    tx2.updateNode(id, (node) => {
      node.html = wholePage(input.html);
    });
    next = tx2.commit().doc;
  } else {
    const made = importPrototype(doc, input.html, { name: input.name, width: input.width, height: input.height });
    id = made.artboardId;
    next = made.doc;
    warnings = made.warnings;
  }
  if (!old) return { doc: next, id, created: true, warnings };
  const { left, top } = doc.nodes[old].styles;
  const tx = new Transaction(next);
  deleteLayers(tx, [old]);
  tx.updateNode(id, (node) => {
    if (left !== void 0) node.styles.left = left;
    if (top !== void 0) node.styles.top = top;
  });
  next = withNodeId(tx.commit().doc, id, old);
  const root = next.nodes[rootId];
  const children = root.children.filter((child) => child !== old);
  children.splice(boards.indexOf(old), 0, old);
  return { doc: { ...next, nodes: { ...next.nodes, [rootId]: { ...root, children } } }, id: old, created: false, warnings };
}
function restoreBoard(doc, source, sourceId) {
  const board = source.nodes[sourceId];
  if (!board || !source.nodes[pageRootId(source)].children.includes(sourceId)) throw new Error(`Board not found: ${sourceId}`);
  const name = displayName(board);
  const made = putBoard(doc, { name, html: "<p>.</p>", width: pxValue(board.styles.width) ?? FALLBACK.width, height: pxValue(board.styles.height) ?? FALLBACK.height });
  const tx = new Transaction(made.doc);
  const target = tx.getNode(made.id);
  deleteLayers(tx, target.children);
  const copy = (id, parentId) => {
    const node = source.nodes[id];
    const next = tx.nextNodeId();
    tx.putNode({ ...node, id: next, parentId, children: [] });
    const children2 = node.children.map((child) => copy(child, next));
    tx.updateNode(next, (draft) => {
      draft.children = children2;
    });
    return next;
  };
  const children = board.children.map((child) => copy(child, made.id));
  const { left, top } = target.styles;
  tx.putNode({ ...board, id: made.id, parentId: target.parentId, children, styles: { ...board.styles, left, top } });
  return { doc: tx.commit().doc, id: made.id };
}
function removeBoards(doc, ids) {
  const boards = doc.nodes[pageRootId(doc)].children;
  for (const id of ids) if (!boards.includes(id)) throw new Error(`Board not found: ${id}`);
  const tx = new Transaction(doc);
  deleteLayers(tx, ids);
  return tx.commit().doc;
}
function boardContent(doc, id) {
  const visit = (nodeId, top) => {
    const node = doc.nodes[nodeId];
    if (!node) return null;
    const { id: _id, parentId: _parent, children, styles, ...rest } = node;
    const { left, top: y, ...own } = styles;
    return [Object.entries(rest).sort(([a], [b]) => a < b ? -1 : 1), Object.entries(top ? own : { ...own, left, top: y }).sort(([a], [b]) => a < b ? -1 : 1), children.map((child) => visit(child, false))];
  };
  return JSON.stringify(visit(id, true));
}
function topLevelOf(doc, nodeId) {
  const reader = readerOf(doc);
  const board = artboardOf(reader, nodeId);
  if (board) return board;
  let node = doc.nodes[nodeId];
  while (node.parentId) {
    const parent = doc.nodes[node.parentId];
    if (!parent || parent.component === "PageRoot") break;
    node = parent;
  }
  return node;
}
var FALLBACK = { width: 400, height: 300 };
function pageFrames(doc, pageId = firstPageId(doc)) {
  const root = doc.nodes[pageRootId(doc, pageId)];
  return root.children.map((id) => doc.nodes[id]).filter((n) => !!n && n.isVisible).map((n) => ({
    id: n.id,
    name: displayName(n),
    component: n.component,
    x: pxValue(n.styles.left) ?? 0,
    y: pxValue(n.styles.top) ?? 0,
    width: pxValue(n.styles.width) ?? FALLBACK.width,
    height: pxValue(n.styles.height) ?? FALLBACK.height
  }));
}
function escapeAttr2(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function inlineNestedEmbeds(html, doc) {
  const frame = /<iframe src="\/__op\/embed\/([^/"]+)\/([^"?]+)\?v=[^"]*"([^>]*)><\/iframe>/g;
  return html.replace(frame, (match, _fileId, encodedId, attrs) => {
    let nodeId;
    try {
      nodeId = decodeURIComponent(encodedId);
    } catch {
      return match;
    }
    const node = doc.nodes[nodeId];
    if (!node || node.component !== "Embed" || node.html === void 0) return match;
    return `<iframe srcdoc="${escapeAttr2(node.html)}"${attrs}></iframe>`;
  });
}
function frameDocumentHtml(doc, nodeId) {
  const top = topLevelOf(doc, nodeId);
  const reader = readerOf(doc);
  const width = pxValue(top.styles.width) ?? FALLBACK.width;
  const height = pxValue(top.styles.height) ?? FALLBACK.height;
  const pageId = Object.values(doc.pages).find((p4) => p4.rootId === top.parentId)?.id;
  const rendered = renderDocumentHtml(reader, STUDIO_RENDER, {
    rootIds: [top.id],
    offsetX: pxValue(top.styles.left) ?? 0,
    offsetY: pxValue(top.styles.top) ?? 0,
    background: pageId && doc.pages[pageId]?.canvasColor || DEFAULT_CANVAS_COLOR,
    fontCss: [],
    extraCss: `html,body{width:${width}px;height:${height}px}`
  });
  const page = inlineNestedEmbeds(rendered, doc);
  return page.replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta name="studio-design-frame" content="${width} ${height}">`);
}
function frameSource(doc, frameId, meta, values, navigation = false) {
  const node = doc.nodes[frameId];
  if (node?.component !== "Embed") return frameDocumentHtml(doc, frameId);
  const size = `<meta name="studio-design-frame" content="${pxValue(node.styles.width) ?? FALLBACK.width} ${pxValue(node.styles.height) ?? FALLBACK.height}">`;
  const html = node.html ?? "";
  const head = size + keysScript() + (navigation ? navigationScript() : "") + (meta?.options?.length ? optionsScript(meta.options, values) : "") + (hasPartMarkers(html) ? partsScript() : "");
  const cut = headStart(html);
  return html.slice(0, cut) + head + html.slice(cut);
}

// src/lib/design/shared.ts
var SHARED_FILE = "studio/shared.json";
function parseShared(text2) {
  if (!text2) return {};
  try {
    const data = JSON.parse(text2);
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}
function sharedText(data) {
  const boards = data.boards && Object.keys(data.boards).length ? data.boards : void 0;
  if (!data.css && !data.js && !boards) return null;
  return `${JSON.stringify({ css: data.css || void 0, js: data.js || void 0, boards }, null, 2)}
`;
}
function sharedFor(data, boardId2) {
  const own = data.boards?.[boardId2];
  if (own === null) return void 0;
  const { css, js } = own ?? data;
  return css || js ? { css: css || void 0, js: js || void 0 } : void 0;
}
function withShared(html, shared) {
  if (!shared?.css && !shared?.js) return html;
  const css = shared.css ? `<style data-studio-shared>${shared.css.replace(/\r?\n/g, " ").replace(/<\/(style)/gi, "<\\/$1")}</style>` : "";
  const js = shared.js ? `<script data-studio-shared>${shared.js.replace(/<\/(script)/gi, "<\\/$1")}</script>` : "";
  const cut = headStart(html);
  return html.slice(0, cut) + css + js + html.slice(cut);
}
function docWithShared(doc, data) {
  let nodes = null;
  for (const page of Object.values(doc.pages)) {
    for (const id of doc.nodes[page.rootId]?.children ?? []) {
      const node = doc.nodes[id];
      if (node?.component !== "Embed" || node.html === void 0) continue;
      const html = withShared(node.html, sharedFor(data, id));
      if (html === node.html) continue;
      nodes ??= { ...doc.nodes };
      nodes[id] = { ...node, html };
    }
  }
  return nodes ? { ...doc, nodes } : doc;
}

// src/lib/design/rounds.ts
function parseEvent(text2) {
  if (!text2) return null;
  try {
    const event = JSON.parse(text2);
    return typeof event?.kind === "string" && typeof event.rev === "string" ? event : null;
  } catch {
    return null;
  }
}
function promptLine(text2, max = 80) {
  const clean2 = text2.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, " ").replace(/\n\s*\[(?:Git Context|Source Hints|Merged Requests)\][\s\S]*$/, "").replace(/^\s*\[Modalit[aà] [^\]]*\]/, "").replace(/^\s*\[[A-Z][\w ]* mode:[^\]]*\]/, "").replace(/\s+/g, " ").trim();
  return clean2.length > max ? `${clean2.slice(0, max - 1).trimEnd()}\u2026` : clean2;
}
function roundsOf(history) {
  const rounds = [];
  const byKey = /* @__PURE__ */ new Map();
  const byHash = /* @__PURE__ */ new Map();
  const events = [];
  let previous = null;
  for (const save of [...history].reverse()) {
    if (save.event) {
      events.push(save.event);
      continue;
    }
    const key = save.turn ?? `session:${save.sessionId ?? ""}`;
    let round2 = byKey.get(key);
    if (!round2) {
      round2 = {
        key,
        number: rounds.length + 1,
        hash: save.hash,
        base: previous,
        title: "",
        titled: false,
        date: save.date,
        sessionId: save.sessionId,
        toolCallId: save.toolCallId,
        saves: [],
        approved: false,
        dropped: null,
        choices: {}
      };
      byKey.set(key, round2);
      rounds.push(round2);
    }
    round2.hash = save.hash;
    round2.date = save.date;
    round2.saves.push(save.hash);
    if (save.toolCallId) round2.toolCallId = save.toolCallId;
    if (save.dropped) round2.dropped = save.dropped;
    if (save.title) {
      round2.title = save.title;
      round2.titled = true;
    } else if (!round2.title && save.prompt) round2.title = save.prompt;
    byHash.set(save.hash, round2);
    previous = save.hash;
  }
  for (const event of events) {
    const round2 = byHash.get(event.rev);
    if (!round2) continue;
    if (event.kind === "title") {
      round2.title = event.title;
      round2.titled = true;
    } else if (event.kind === "approve") round2.approved = true;
    else if (event.kind === "unapprove") round2.approved = false;
    else if (event.kind === "choices") round2.choices[event.board] = event.values;
  }
  return rounds.reverse();
}

// src/lib/design/names.ts
function designSlug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "design";
}

// src/lib/design/trial.ts
var TRIAL_ACTIONS = ["click", "dblclick", "hover", "fill", "type", "press", "select", "scroll", "drag", "wait", "shot", "read", "eval"];
var TRIAL_BUDGET_MS = 2e4;
var TRIAL_HOST_MS = 32e3;
var TRIAL_META = "studio-design-trial";
var MAX_STEPS = 40;
var MAX_SHOTS = 6;
var MAX_WAIT_MS = 1e4;
var AsyncFunction = (async () => {
}).constructor;
function functionBody(code) {
  try {
    new AsyncFunction(`return (${code}
)`);
    return `return (${code}
)`;
  } catch {
    new AsyncFunction(code);
    return code;
  }
}
function cleanSteps(raw) {
  if (!Array.isArray(raw) || !raw.length) throw new Error('steps needs at least one step, e.g. [{"do":"click","target":"text=Save"},{"do":"shot"}].');
  if (raw.length > MAX_STEPS) throw new Error(`At most ${MAX_STEPS} steps per trial.`);
  const steps = raw.map((item, index) => {
    const fail = (message) => {
      throw new Error(`Step ${index + 1}: ${message}`);
    };
    const action = item?.do;
    if (!TRIAL_ACTIONS.includes(action)) fail(`"do" must be one of ${TRIAL_ACTIONS.join(", ")}.`);
    const step = { do: action };
    for (const key of ["target", "to", "text", "key", "code"]) if (item[key] !== void 0) step[key] = String(item[key]);
    for (const key of ["ms", "at", "by"]) {
      if (item[key] === void 0) continue;
      const value = Number(item[key]);
      if (!Number.isFinite(value) || key !== "by" && value < 0) fail(`${key} must be a number${key === "by" ? "" : " of at least 0"}.`);
      step[key] = value;
    }
    const need = (key) => {
      if (step[key] === void 0 || step[key] === "" && key !== "text") fail(`${action} needs "${key}".`);
    };
    if (["click", "dblclick", "hover", "fill", "select", "drag"].includes(action)) need("target");
    if (["fill", "type", "select"].includes(action)) need("text");
    if (action === "press") need("key");
    if (action === "drag") need("to");
    if (action === "scroll") need("by");
    if (action === "wait" && step.ms === void 0 && !step.target) fail('wait needs "ms" or a "target" to appear.');
    if (action === "eval") {
      need("code");
      try {
        functionBody(step.code);
      } catch (error) {
        fail(`the code does not parse: ${error.message}`);
      }
    }
    return step;
  });
  if (steps.filter((step) => step.do === "shot").length > MAX_SHOTS) throw new Error(`At most ${MAX_SHOTS} shots per trial.`);
  if (steps.reduce((sum, step) => sum + (step.ms ?? 0), 0) > MAX_WAIT_MS) throw new Error(`The waits add up to more than ${MAX_WAIT_MS / 1e3} s.`);
  return steps;
}
function trialRuntime(steps, budget) {
  const HOVER = "data-studio-hover";
  const FOCUS = "data-studio-focus";
  const RING = "data-studio-focus-visible";
  const WITHIN = "data-studio-focus-within";
  const ACTIVE = "data-studio-active";
  const FOCUSABLE = 'a[href], area[href], button, input:not([type="hidden"]), select, textarea, summary, dialog, [tabindex], [contenteditable]:not([contenteditable="false"])';
  const TEXTUAL = /^(text|search|url|tel|email|password|number|date|month|week|time|datetime-local|)$/;
  let focused = null;
  let hovered = null;
  let captured = null;
  let keyboard = false;
  let lastChange = 0;
  const dirty = /* @__PURE__ */ new Set();
  const setTimer = window.setTimeout.bind(window);
  const clock = () => performance.now();
  const sleep2 = (ms) => new Promise((resolve5) => {
    if (!document.hidden || ms > 300) return void setTimer(resolve5, ms);
    const end = clock() + ms;
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      if (clock() < end) return channel.port2.postMessage(0);
      channel.port1.close();
      resolve5();
    };
    channel.port2.postMessage(0);
  });
  const shown = (el) => {
    if (!el.checkVisibility({ visibilityProperty: true })) return false;
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  const squash = (text2) => (text2 || "").replace(/\s+/g, " ").trim();
  const describe2 = (el) => {
    const text2 = squash(el.getAttribute("aria-label") || el.innerText).slice(0, 40);
    const name = el.classList[0];
    return `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : name ? `.${name}` : ""}>${text2 ? ` \u201C${text2}\u201D` : ""}`;
  };
  const isField = (el) => el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement && TEXTUAL.test(el.type);
  const isRich = (el) => el instanceof HTMLElement && (el.isContentEditable || el.matches('[contenteditable]:not([contenteditable="false"])'));
  const isOff = (el) => el.matches(":disabled") || el.closest("[inert]") !== null;
  const PSEUDO = [
    [/:hover(?![-\w])/g, ":hover", HOVER],
    [/:focus-visible(?![-\w])/g, ":focus-visible", RING],
    [/:focus-within(?![-\w])/g, ":focus-within", WITHIN],
    [/:focus(?![-\w])/g, ":focus", FOCUS],
    [/:active(?![-\w])/g, ":active", ACTIVE]
  ];
  const patched = /* @__PURE__ */ new WeakSet();
  const patchRules = (rules) => {
    for (const rule of Array.from(rules)) {
      if (!patched.has(rule)) {
        patched.add(rule);
        const style = rule;
        if (style.selectorText && /:(hover|focus|active)/.test(style.selectorText)) {
          let next = style.selectorText;
          for (const [pattern, pseudo, attribute] of PSEUDO) next = next.replace(pattern, `:is(${pseudo}, [${attribute}])`);
          try {
            style.selectorText = next;
          } catch {
          }
        }
      }
      const inner = rule.cssRules;
      if (inner && inner.length) patchRules(inner);
    }
  };
  const patchStyles2 = () => {
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        patchRules(sheet.cssRules);
      } catch {
      }
    }
  };
  const mark = (attribute, on) => {
    for (const el of Array.from(document.querySelectorAll(`[${attribute}]`))) if (!on.has(el)) el.removeAttribute(attribute);
    for (const el of on) if (!el.hasAttribute(attribute)) el.setAttribute(attribute, "");
  };
  const lineage = (el) => {
    const out = /* @__PURE__ */ new Set();
    for (let at = el; at; at = at.parentElement) out.add(at);
    return out;
  };
  const canFocus = (el) => el.matches(FOCUSABLE) && !isOff(el) && el.checkVisibility();
  const commitChange = (el) => {
    if (dirty.delete(el)) el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const setFocus = (el) => {
    const old = focused && focused.isConnected ? focused : null;
    if (old === el) return;
    focused = el;
    mark(FOCUS, new Set(el ? [el] : []));
    mark(RING, new Set(el && (keyboard || isField(el) || isRich(el)) ? [el] : []));
    mark(WITHIN, lineage(el));
    if (old) {
      commitChange(old);
      old.dispatchEvent(new FocusEvent("blur", { relatedTarget: el, composed: true }));
      old.dispatchEvent(new FocusEvent("focusout", { relatedTarget: el, bubbles: true, composed: true }));
    }
    if (el && focused === el) {
      el.dispatchEvent(new FocusEvent("focus", { relatedTarget: old, composed: true }));
      el.dispatchEvent(new FocusEvent("focusin", { relatedTarget: old, bubbles: true, composed: true }));
    }
  };
  for (const proto of [HTMLElement.prototype, SVGElement.prototype]) {
    proto.focus = function() {
      if (canFocus(this)) setFocus(this);
    };
    proto.blur = function() {
      if (focused === this) setFocus(null);
    };
  }
  Object.defineProperty(document, "activeElement", { configurable: true, get: () => focused && focused.isConnected ? focused : document.body });
  document.hasFocus = () => true;
  Element.prototype.setPointerCapture = function() {
    captured = this;
  };
  Element.prototype.releasePointerCapture = function() {
    if (captured === this) captured = null;
  };
  Element.prototype.hasPointerCapture = function() {
    return captured === this;
  };
  const labelOf = (el) => squash(el.getAttribute("aria-label") || el.getAttribute("placeholder") || (el instanceof HTMLInputElement && /^(button|submit|reset)$/.test(el.type) ? el.value : "") || el.innerText || el.getAttribute("title")).toLowerCase();
  const matches = (target) => {
    if (!/^text=/i.test(target)) {
      try {
        return Array.from(document.querySelectorAll(target));
      } catch {
        throw new Error(`"${target}" is not a valid CSS selector. Use CSS, or text=Visible text.`);
      }
    }
    const wanted = squash(target.slice(5)).toLowerCase();
    const all = Array.from(document.body.querySelectorAll("*")).filter((el) => !/^(SCRIPT|STYLE|TEMPLATE)$/.test(el.tagName));
    const exact = all.filter((el) => labelOf(el) === wanted);
    const found = exact.length ? exact : all.filter((el) => labelOf(el).includes(wanted));
    const deepest = found.filter((el) => !found.some((other) => other !== el && el.contains(other)));
    return Array.from(new Set(deepest.map((el) => el.closest('button, a, label, [role="button"], [role="option"], [role="tab"], [role="menuitem"]') || el)));
  };
  let note = "";
  const find2 = (target) => {
    const all = matches(target);
    const seen2 = all.filter(shown);
    if (!seen2.length) throw new Error(all.length ? `"${target}" matches ${all.length} hidden element(s), none visible.` : `Nothing matches "${target}".`);
    note = seen2.length > 1 ? ` (first of ${seen2.length})` : "";
    return seen2[0];
  };
  const fire = (el, type, x, y, more = {}) => {
    const quiet = /(enter|leave)$/.test(type);
    const init = { bubbles: !quiet, cancelable: !quiet, composed: true, view: window, clientX: x, clientY: y, ...more };
    return el.dispatchEvent(type.startsWith("pointer") ? new PointerEvent(type, { ...init, pointerId: 1, pointerType: "mouse", isPrimary: true }) : new MouseEvent(type, init));
  };
  const pointOf = (el) => {
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const box = Array.from(el.getClientRects()).find((r2) => r2.width > 0 && r2.height > 0) || el.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  };
  const aim = (el) => {
    const { x, y } = pointOf(el);
    const hit = document.elementFromPoint(x, y);
    if (!hit) throw new Error(`${describe2(el)} is outside the board.`);
    const label = hit.closest("label");
    if (hit !== el && !el.contains(hit) && !(label && label.control === el)) throw new Error(`${describe2(el)} is covered by ${describe2(hit)}.`);
    return { x, y, hit };
  };
  const moveTo = (hit, x, y, buttons = 0) => {
    const old = hovered && hovered.isConnected ? hovered : null;
    if (old !== hit) {
      const before = lineage(old);
      const after = lineage(hit);
      hovered = hit;
      mark(HOVER, after);
      if (old) {
        for (const kind of ["pointer", "mouse"]) {
          fire(old, `${kind}out`, x, y, { relatedTarget: hit, buttons });
          for (const el of before) if (!after.has(el)) fire(el, `${kind}leave`, x, y, { relatedTarget: hit, buttons });
        }
      }
      for (const kind of ["pointer", "mouse"]) {
        fire(hit, `${kind}over`, x, y, { relatedTarget: old, buttons });
        for (const el of Array.from(after).reverse()) if (!before.has(el)) fire(el, `${kind}enter`, x, y, { relatedTarget: old, buttons });
      }
    }
    const receiver = captured || hit;
    fire(receiver, "pointermove", x, y, { buttons });
    fire(receiver, "mousemove", x, y, { buttons });
  };
  const press = (hit, x, y, detail) => {
    keyboard = false;
    mark(ACTIVE, lineage(hit));
    fire(hit, "pointerdown", x, y, { buttons: 1, detail: 0 });
    if (!fire(hit, "mousedown", x, y, { buttons: 1, detail })) return;
    let at = hit;
    while (at && !canFocus(at)) at = at.parentElement;
    const label = hit.closest("label");
    const control = label && label.control;
    if (!control || at !== null) setFocus(at);
  };
  const dismiss = (hit) => {
    const open = Array.from(document.querySelectorAll("[popover]:popover-open"));
    for (const el of open.reverse()) {
      if (el.popover !== "auto" || el.contains(hit)) continue;
      const source = hit.closest("[popovertarget]");
      if (source && source.getAttribute("popovertarget") === el.id) continue;
      el.hidePopover();
    }
  };
  const release = (hit, x, y, detail) => {
    const receiver = captured || hit;
    fire(receiver, "pointerup", x, y, { detail: 0 });
    fire(receiver, "mouseup", x, y, { detail });
    captured = null;
    mark(ACTIVE, /* @__PURE__ */ new Set());
  };
  const click = (el, times = 1) => {
    if (el instanceof HTMLSelectElement) throw new Error('A native menu cannot be clicked open: use {"do":"select"}.');
    if (isOff(el)) throw new Error(`${describe2(el)} is disabled.`);
    for (let n = 1; n <= times; n++) {
      if (!el.isConnected) break;
      const { x, y, hit } = aim(el);
      moveTo(hit, x, y);
      press(hit, x, y, n);
      release(hit, x, y, n);
      dismiss(hit);
      if (hit.isConnected) fire(hit, "click", x, y, { detail: n });
      if (n === 2 && hit.isConnected) fire(hit, "dblclick", x, y, { detail: 2 });
    }
  };
  const drag = async (from, to) => {
    const start = aim(from);
    const end = pointOf(to);
    const source = from.closest('[draggable="true"]');
    const data = source ? new DataTransfer() : null;
    const send = (el, type, x, y) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: data }));
    moveTo(start.hit, start.x, start.y);
    press(start.hit, start.x, start.y, 1);
    if (source && !send(source, "dragstart", start.x, start.y)) return;
    let over = null;
    const moves = 8;
    for (let n = 1; n <= moves; n++) {
      const x = start.x + (end.x - start.x) * n / moves;
      const y = start.y + (end.y - start.y) * n / moves;
      const hit = document.elementFromPoint(x, y) || document.documentElement;
      if (source) {
        if (over !== hit) {
          send(hit, "dragenter", x, y);
          if (over) send(over, "dragleave", x, y);
        }
        over = hit;
        send(hit, "dragover", x, y);
      } else moveTo(hit, x, y, 1);
      await sleep2(16);
    }
    const last2 = document.elementFromPoint(end.x, end.y) || document.documentElement;
    if (source) {
      send(last2, "drop", end.x, end.y);
      send(source, "dragend", end.x, end.y);
    }
    release(last2, end.x, end.y, 1);
  };
  const setValue = (el, value) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
  };
  const caret = (el) => {
    const end = el.value.length;
    try {
      return [el.selectionStart ?? end, el.selectionEnd ?? end];
    } catch {
      return [end, end];
    }
  };
  const setCaret = (el, start, end = start) => {
    try {
      el.setSelectionRange(start, end);
    } catch {
    }
  };
  const edit = (el, inputType, data) => {
    if (!el.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, composed: true, inputType, data }))) return;
    if (isField(el)) {
      if (el.readOnly) return;
      let [start, end] = caret(el);
      if (data === null && start === end) {
        if (inputType === "deleteContentBackward") start = Math.max(0, start - 1);
        else end = Math.min(el.value.length, end + 1);
      }
      const next = el.value.slice(0, start) + (data || "") + el.value.slice(end);
      if (data && el.maxLength >= 0 && next.length > el.maxLength) return;
      setValue(el, next);
      setCaret(el, start + (data || "").length);
      dirty.add(el);
    } else if (data === null) el.textContent = (el.textContent || "").slice(0, -1);
    else el.append(document.createTextNode(data));
    el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType, data }));
  };
  const editable = (target) => {
    const el = target ? find2(target) : document.activeElement;
    if (!isField(el) && !isRich(el) && !(el instanceof HTMLInputElement)) throw new Error(`${el ? describe2(el) : "The page"} is not a text field.`);
    if (isOff(el) || isField(el) && el.readOnly) throw new Error(`${describe2(el)} is disabled or read-only.`);
    return el;
  };
  const fill = (el, text2) => {
    keyboard = false;
    setFocus(el);
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      setValue(el, text2);
      if (el.value !== text2) throw new Error(`${describe2(el)} does not accept \u201C${text2}\u201D.`);
      if (isField(el)) setCaret(el, text2.length);
    } else el.textContent = text2;
    el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertReplacementText", data: text2 }));
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      dirty.delete(el);
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  };
  const tabStops = () => {
    const modal = Array.from(document.querySelectorAll("dialog:modal")).pop();
    return Array.from((modal || document).querySelectorAll(FOCUSABLE)).filter((el) => canFocus(el) && el.tabIndex >= 0 && el.tagName !== "DIALOG");
  };
  const activate = (el) => {
    const { x, y } = pointOf(el);
    fire(el, "click", x, y, { detail: 0 });
  };
  const changed = (el) => {
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const keyDefault = (el, key, held) => {
    const textual = isField(el) || isRich(el);
    if (key === "Tab") {
      const stops = tabStops();
      const at = stops.indexOf(el);
      const next = at < 0 ? held.shift ? stops.length - 1 : 0 : (at + (held.shift ? -1 : 1) + stops.length) % stops.length;
      return setFocus(stops[next] || null);
    }
    if (key === "Escape") {
      const popover = Array.from(document.querySelectorAll("[popover]:popover-open")).filter((p4) => p4.popover === "auto").pop();
      if (popover) return popover.hidePopover();
      const modal = Array.from(document.querySelectorAll("dialog:modal")).pop();
      if (modal && modal.dispatchEvent(new Event("cancel", { cancelable: true }))) modal.close();
      return;
    }
    if (held.ctrl || held.alt) {
      if (held.ctrl && key.toLowerCase() === "a" && isField(el)) setCaret(el, 0, el.value.length);
      return;
    }
    if (key === "Enter") {
      if (el instanceof HTMLTextAreaElement || isRich(el)) return edit(el, "insertLineBreak", "\n");
      if (el instanceof HTMLInputElement) {
        commitChange(el);
        const form = el.form;
        if (!form) return;
        const button = Array.from(form.elements).find((item) => (item instanceof HTMLButtonElement || item instanceof HTMLInputElement) && item.type === "submit");
        if (button) activate(button);
        else form.requestSubmit();
        return;
      }
      if (el.matches("a[href], button, summary")) activate(el);
      return;
    }
    if (textual) {
      if (key.length === 1) return edit(el, "insertText", key);
      if (key === "Backspace") return edit(el, "deleteContentBackward", null);
      if (key === "Delete") return edit(el, "deleteContentForward", null);
      if (!isField(el)) return;
      const [start, end] = caret(el);
      if (key === "ArrowLeft") setCaret(el, start === end ? Math.max(0, start - 1) : start);
      if (key === "ArrowRight") setCaret(el, start === end ? end + 1 : end);
      if (key === "Home") setCaret(el, 0);
      if (key === "End") setCaret(el, el.value.length);
      return;
    }
    if (key === " " && el.matches('button, summary, input[type="checkbox"], input[type="radio"]')) return activate(el);
    const step = /^Arrow(Down|Right)$/.test(key) ? 1 : /^Arrow(Up|Left)$/.test(key) ? -1 : 0;
    if (!step) return;
    if (el instanceof HTMLSelectElement) {
      const next = Math.min(el.options.length - 1, Math.max(0, el.selectedIndex + step));
      if (next === el.selectedIndex) return;
      el.selectedIndex = next;
      changed(el);
    } else if (el instanceof HTMLInputElement && el.type === "range") {
      const before = el.value;
      const up = key === "ArrowRight" || key === "ArrowUp";
      if (up) el.stepUp();
      else el.stepDown();
      if (el.value !== before) changed(el);
    } else if (el instanceof HTMLInputElement && el.type === "radio") {
      const group = tabStops().filter((item) => item instanceof HTMLInputElement && item.type === "radio" && item.name === el.name && item.form === el.form);
      const next = group[(group.indexOf(el) + step + group.length) % group.length];
      if (!next || next === el) return;
      setFocus(next);
      activate(next);
    }
  };
  const pressKey = (combo) => {
    const parts = combo === "+" ? ["+"] : combo.split(/\+(?!$)/);
    const raw = parts.pop();
    const key = raw === "Space" ? " " : raw;
    const has = (name) => parts.some((part) => name.test(part));
    const init = {
      key,
      code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key === " " ? "Space" : key,
      ctrlKey: has(/^(ctrl|control)$/i),
      metaKey: has(/^(cmd|command|meta)$/i),
      altKey: has(/^(alt|option)$/i),
      shiftKey: has(/^shift$/i),
      bubbles: true,
      cancelable: true,
      composed: true
    };
    keyboard = true;
    const el = document.activeElement || document.body;
    if (el.dispatchEvent(new KeyboardEvent("keydown", init))) keyDefault(el, key, { ctrl: init.ctrlKey || init.metaKey, shift: init.shiftKey, alt: init.altKey });
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keyup", init));
  };
  const moving = () => document.getAnimations().filter((a) => {
    const end = a.effect ? a.effect.getComputedTiming().endTime : 0;
    return a.playState === "running" && Number.isFinite(Number(end));
  });
  const settle = async () => {
    const end = clock() + 1e3;
    await sleep2(20);
    while (clock() < end && (!document.hidden && moving().length || clock() - lastChange < 50)) await sleep2(20);
    for (const animation of moving()) {
      try {
        animation.finish();
      } catch {
      }
    }
    await sleep2(0);
  };
  const freeze = async (at) => {
    const end = clock() + 120;
    while (!moving().length && clock() < end) await sleep2(10);
    const list = moving();
    for (const animation of list) {
      animation.pause();
      animation.currentTime = at;
    }
    return () => {
      for (const animation of list) animation.play();
    };
  };
  const cut = (text2, size) => text2.length > size ? `${text2.slice(0, size)}\u2026 (${text2.length} characters)` : text2;
  const read = (target) => {
    const el = target ? find2(target) : document.body;
    const box = el.getBoundingClientRect();
    const out = { element: describe2(el), box: [box.left, box.top, box.width, box.height].map(Math.round), text: cut(squash(el.innerText), 1500) };
    if ("value" in el && el.tagName !== "LI") out.value = el.value;
    if (el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type)) out.checked = el.checked;
    for (const name of ["aria-checked", "aria-selected", "aria-expanded", "aria-pressed", "aria-activedescendant"]) if (el.hasAttribute(name)) out[name] = el.getAttribute(name);
    if (isOff(el)) out.disabled = true;
    const active = document.activeElement;
    if (active && active !== document.body && (el === active || el.contains(active))) out.focus = describe2(active);
    return JSON.stringify(out);
  };
  const scroll = async (target, by) => {
    let el = target ? find2(target) : document.scrollingElement;
    while (target && el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    const box = el || document.scrollingElement || document.documentElement;
    const before = box.scrollTop;
    const root = box === document.scrollingElement;
    let heard = false;
    const listener = () => heard = true;
    (root ? document : box).addEventListener("scroll", listener, { once: true });
    box.scrollBy({ top: by, behavior: "instant" });
    await sleep2(80);
    if (!heard && box.scrollTop !== before) (root ? document : box).dispatchEvent(new Event("scroll", { bubbles: root }));
    return `scrolled from ${Math.round(before)} to ${Math.round(box.scrollTop)} of ${box.scrollHeight - box.clientHeight}`;
  };
  const pick = (el, text2) => {
    if (!(el instanceof HTMLSelectElement)) throw new Error(`${describe2(el)} is not a native select: click it instead.`);
    const option = Array.from(el.options).find((o) => o.value === text2) || Array.from(el.options).find((o) => squash(o.text) === squash(text2));
    if (!option) throw new Error(`No option \u201C${text2}\u201D. Options: ${Array.from(el.options).map((o) => squash(o.text)).join(", ")}.`);
    setFocus(el);
    el.value = option.value;
    changed(el);
  };
  const shots = [];
  const trial = { fns: [], run };
  async function perform(step, index, api) {
    const { target } = step;
    switch (step.do) {
      case "click":
      case "dblclick": {
        const el = find2(target);
        const name = describe2(el);
        click(el, step.do === "click" ? 1 : 2);
        return name + note;
      }
      case "hover": {
        const el = find2(target);
        const { x, y, hit } = aim(el);
        moveTo(hit, x, y);
        return describe2(el) + note;
      }
      case "fill": {
        const el = editable(target);
        fill(el, step.text);
        return describe2(el) + note;
      }
      case "type": {
        const el = editable(target);
        keyboard = false;
        setFocus(el);
        for (const char of step.text) {
          pressKey(char);
          await sleep2(15);
        }
        return describe2(el) + note;
      }
      case "press":
        if (target) setFocus(find2(target));
        pressKey(step.key);
        return `${step.key}, focus on ${describe2(document.activeElement || document.body)}`;
      case "select": {
        const el = find2(target);
        pick(el, step.text);
        return `${describe2(el)} = ${el.value}${note}`;
      }
      case "scroll":
        return scroll(target, step.by);
      case "drag": {
        const from = find2(target);
        const to = find2(step.to);
        const names = `${describe2(from)} to ${describe2(to)}`;
        await drag(from, to);
        return names;
      }
      case "wait": {
        if (!target) {
          await sleep2(step.ms);
          return `${step.ms} ms`;
        }
        const start = clock();
        const end = start + (step.ms ?? 3e3);
        while (!matches(target).some(shown)) {
          if (clock() > end) throw new Error(`"${target}" did not appear in ${step.ms ?? 3e3} ms.`);
          await sleep2(20);
        }
        return `${target} appeared after ${Math.round(clock() - start)} ms`;
      }
      case "shot": {
        const image2 = await api.capture(target ? find2(target) : null);
        shots.push({ ...image2, step: index });
        return `image ${shots.length}${step.at === void 0 ? "" : ` at ${step.at} ms`}`;
      }
      case "read":
        return read(target);
      case "eval": {
        const fn5 = trial.fns[index];
        if (!fn5) throw new Error("The code did not load: is a tag left open in the board?");
        const value = await fn5();
        const text2 = value instanceof Element ? describe2(value) : JSON.stringify(value);
        return cut(text2 === void 0 ? "undefined" : text2, 4e3);
      }
    }
  }
  async function run(api) {
    const out = [];
    const end = clock() + budget;
    new MutationObserver(() => lastChange = clock()).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    const first = document.querySelector("[autofocus]");
    if (first && !focused && canFocus(first)) setFocus(first);
    for (const [index, step] of steps.entries()) {
      const known = api.errors().length;
      let ok = true;
      let detail;
      try {
        if (clock() > end) throw new Error("Not run: the trial reached its time limit. Split it in two.");
        patchStyles2();
        if (step.do !== "wait" && step.at === void 0) await settle();
        const resume = step.at === void 0 ? null : await freeze(step.at);
        note = "";
        try {
          detail = await perform(step, index, api);
        } finally {
          if (resume) resume();
        }
        await sleep2(0);
      } catch (error) {
        ok = false;
        detail = String(error && error.message || error);
      }
      const fresh = api.errors().slice(known);
      if (fresh.length) detail += ` [page error: ${fresh.join("; ")}]`;
      out.push({ ok, detail });
      if (!ok) break;
    }
    if (steps[steps.length - 1].at === void 0) await settle();
    return { steps: out, shots };
  }
  window.__studioTrial = trial;
}
function stepFunctions(steps) {
  if (!steps.some((step) => step.code)) return "";
  const list = steps.map((step) => step.code ? `async function(){${functionBody(step.code)}
}` : "null").join(",");
  return `<script>window.__studioTrial.fns=[${list.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--")}];</script>`;
}
function withTrial(source, steps) {
  const plain2 = steps.map(({ code: _code, ...step }) => step);
  const data = JSON.stringify(plain2).replace(/</g, "\\u003c");
  const head = `<meta name="${TRIAL_META}" content="${TRIAL_HOST_MS}"><script>(${inline(trialRuntime)})(${data},${TRIAL_BUDGET_MS});</script>`;
  const anchor = '<meta name="studio-design-frame"';
  const at = source.indexOf(anchor);
  if (at < 0) throw new Error("This board cannot be tried.");
  return source.slice(0, at) + head + source.slice(at) + stepFunctions(steps);
}

// src/lib/design/spec.ts
var SPEC_FILE = "studio/spec.json";
var SPEC_KINDS = ["element", "state", "size", "shortcut", "text", "token", "behavior"];
function parseSpec(text2) {
  if (!text2) return null;
  try {
    const spec = JSON.parse(text2);
    return typeof spec?.rev === "string" && Array.isArray(spec.rows) ? spec : null;
  } catch {
    return null;
  }
}
var specText = (spec) => JSON.stringify(spec, null, 2) + "\n";
function openRows(spec) {
  return spec.rows.filter((row) => !row.excluded && row.status !== "met");
}
function mergeRows(previous, next) {
  const known = new Map(previous.map((row) => [row.text, row]));
  let last2 = previous.reduce((max, row) => Math.max(max, Number(row.id.slice(2)) || 0), 0);
  const seen2 = /* @__PURE__ */ new Set();
  const rows = [];
  for (const item of next) {
    const text2 = String(item.text ?? "").replace(/\s+/g, " ").trim();
    if (!text2 || seen2.has(text2)) continue;
    seen2.add(text2);
    const kind = SPEC_KINDS.find((k4) => k4 === item.kind) ?? "element";
    const board = typeof item.board === "string" && item.board.trim() ? item.board.trim() : void 0;
    const old = known.get(text2);
    rows.push({ ...old ?? { id: `S-${String(++last2).padStart(2, "0")}`, status: "open" }, kind, text: text2, ...board ? { board } : {} });
  }
  return rows;
}

// extensions/design/guide.ts
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
var RULES_FILE = join(".omp", "design-rules.md");
var INLINE_BYTES = 6e3;
var MAX_HEADINGS = 70;
var MAX_SOURCES = 14;
var MAX_FILES = 6e4;
var RULES_HEADER = `# Design rules
<!-- Used by Studio Design. Edit freely: keep the P-/T- ids, one rule per line. -->
`;
var SECTIONS = { preference: { title: "## Preferences", prefix: "P" }, translation: { title: "## Translation to the app", prefix: "T" } };
function text(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}
function rulesPath(cwd, mainRoot) {
  const own = join(cwd, RULES_FILE);
  return existsSync(own) ? own : join(mainRoot, RULES_FILE);
}
function readRules(path) {
  return text(path);
}
function editRules(path, add, remove) {
  let current = text(path) ?? RULES_HEADER;
  const drop = new Set(remove.map((id) => id.trim().toUpperCase()));
  if (drop.size) current = current.split("\n").filter((line) => !drop.has(/^- \*\*([PT]-\d+)\*\*/.exec(line)?.[1] ?? "")).join("\n");
  for (const { section, text: raw } of add) {
    const rule = raw.replace(/\s+/g, " ").trim();
    if (!rule || current.includes(` ${rule}
`)) continue;
    const { title, prefix } = SECTIONS[section];
    const last2 = [...current.matchAll(new RegExp(`\\*\\*${prefix}-(\\d+)\\*\\*`, "g"))].reduce((max, m) => Math.max(max, Number(m[1])), 0);
    const line = `- **${prefix}-${String(last2 + 1).padStart(2, "0")}** ${rule}`;
    if (!current.includes(title)) current = `${current.trimEnd()}

${title}
`;
    const start = current.indexOf(title) + title.length;
    const next = current.indexOf("\n## ", start);
    const end = next === -1 ? current.length : next;
    current = `${current.slice(0, end).trimEnd()}
${line}
${next === -1 ? "" : current.slice(end)}`;
  }
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp.${process.pid}`;
  writeFileSync(tmp, current.endsWith("\n") ? current : `${current}
`, "utf8");
  renameSync(tmp, path);
  return current;
}
function projectDoc(root, name) {
  for (const dir of ["", "docs"]) {
    let names;
    try {
      names = readdirSync(join(root, dir));
    } catch {
      continue;
    }
    const found = names.find((n) => n.toLowerCase() === name.toLowerCase());
    if (found) return dir ? `${dir}/${found}` : found;
  }
  return null;
}
function describeDoc(root, rel2) {
  const body = text(join(root, rel2)) ?? "";
  if (Buffer.byteLength(body, "utf8") <= INLINE_BYTES) return `### ${rel2}
${body.trim()}`;
  const headings = body.split("\n").map((line, index) => ({ line, number: index + 1 })).filter(({ line }) => /^#{1,3} /.test(line));
  const shown = headings.slice(0, MAX_HEADINGS).map(({ line, number }) => `${number}: ${line}`);
  return `### ${rel2} (long: read the sections you need by line, the ones on this screen first)
${shown.join("\n")}${headings.length > shown.length ? `
\u2026 ${headings.length - shown.length} more headings` : ""}`;
}
function listFiles(root) {
  try {
    const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    return out.toString("utf8").split("\0").filter(Boolean).slice(0, MAX_FILES);
  } catch {
    const files = [];
    const visit = (dir, depth) => {
      let entries;
      try {
        entries = readdirSync(join(root, dir), { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (files.length >= 5e3 || entry.name.startsWith(".") || entry.name === "node_modules") continue;
        const rel2 = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (depth < 4) visit(rel2, depth + 1);
        } else files.push(rel2);
      }
    };
    visit("", 0);
    return files;
  }
}
var SKIP = /(^|\/)(node_modules|vendor|dist|build|target|out|coverage|test|tests|fixtures|proto|ricerca)\//i;
var UI_FILE = /* @__PURE__ */ new Set([".svelte", ".vue", ".tsx", ".jsx", ".html", ".htm", ".astro", ".aspx", ".ascx", ".master", ".cshtml", ".razor", ".xaml", ".swift", ".storyboard", ".qml", ".blade.php"]);
var STYLE_NAME = /(^|\/)(tailwind\.config\.[a-z]+|components\.json|theme[^/]*\.(ts|js|json|css|scss)|[^/]*tokens?[^/]*\.(css|scss|json|ts)|colors?\.xml|styles?\.xml|themes?\.xml|[^/]*(Colors?|Theme)\.(swift|kt)|App\.xaml)$/i;
function projectStyle(root) {
  const files = listFiles(root).filter((file) => !SKIP.test(file));
  const named2 = files.filter((file) => STYLE_NAME.test(file));
  const sheets = files.filter((file) => /\.(css|scss|less)$/i.test(file) && !named2.includes(file)).slice(0, 60).map((file) => ({ file, body: text(join(root, file)) ?? "" })).filter(({ body }) => /:root|@theme|\$[a-z-]+\s*:/.test(body) || body.length > 1500).sort((a, b) => b.body.length - a.body.length).map(({ file }) => file);
  const screens = files.filter((file) => UI_FILE.has(extname(file).toLowerCase()));
  const apple = files.some((file) => /\.xcodeproj\/|(^|\/)Package\.swift$/.test(file)) && files.some((file) => file.endsWith(".swift"));
  const android = files.some((file) => /AndroidManifest\.xml$/.test(file));
  return { sources: [...named2, ...sheets].slice(0, MAX_SOURCES), hasUi: named2.length + sheets.length + screens.length > 0, platform: apple ? "apple" : android ? "android" : "web" };
}
var BASE = `## Working with the user
Studio Design is where you and the user talk by showing, from the first sketch: not where you deliver finished work.
- First boards at once. Read what the request touches, then publish; no complete version elsewhere, no polishing in private.
- Variants to choose from: rough and comparable, the same data, only what tells them apart. Then stop and ask which one. Interaction, extra states, phone and dark theme come after, only on the chosen one. If the choice is about a movement, make just that piece interactive.
- App code waits for the choice. If one message asks for both boards and code, publish the boards first; before a wide code change say how many files it touches and wait for a yes, even when the request sounds like an order.
- Explicit approval in chat or an instruction to implement the design just shown (e.g. "ok perfetto implementa") is the go-ahead. Call write_spec with that exact version and chatApproval quoting the user, even for an existing unconfirmed spec. Never ask for a second approval or a click in Studio. Praise, examples, requests for changes and ambiguous choices are not consent. Read get_spec, implement and close with check_spec.
- Everything about a board happens here: try_board clicks, types, presses keys, scrolls, drags, measures and takes images, also halfway through an animation. Your browser is only for the real app and for websites; opening a board there is blocked.

## Always
- Start from the real interface. When the request touches an existing screen, first list from its sources every control, state and hint it has; the design keeps them all, or you pass the ones you remove in \`dropped\`.
- Realistic data in the language of the interface, real characters (\xE0, \u20AC), never lorem ipsum.
- Show the states that matter: empty, loading, error, long text, disabled, focus.
- No decorative gradients, glassmorphism, emoji as icons, colored side borders or generic pill buttons unless the project or the user asks for them.
- Look at your render (get_screenshot, or the images publish_boards returns) and compare it with these rules and the request before presenting it. When a behavior matters, try it with try_board.

## Boards
- One request = one version, with a short \`title\` in the user's language (2-6 words saying what changed). Fix small things with write_html in the same turn.
- Still boards are laid out with flexbox: no margin, grid, inline or table.
- In each board of publish_boards write name, width and height before html: the user sees the board take its place while you are still writing it.
- Same name = same board: reuse names across versions. Variants are boards of the same version with the same \`group\`, names "A \xB7 \u2026", "B \xB7 \u2026" and a \`note\` saying why each exists. Light and dark of the same screen share a group too.
- Decide what each board needs. Still board: exploring look and layout, inventories of elements, states, light/dark. Interactive board: the user has to judge a behavior (typing, opening, dragging, animating) or compare options live. If the user said which, do that.
- Options the user can switch in an interactive board must be declared in \`options\`. In the page put data-option="ID" on the control (native checkbox, radio, select, or a button; add data-value="x" on each button of a choice) and Studio wires it; or draw your own and use window.studioOptions: get(id), set(id, value), onChange((id, value, all) => \u2026). Re-render from onChange. Don't add a second click handler that toggles the same option.
- The user sends feedback from the board with the full state of the options. An option that is on is only what they were looking at, not approval: their written feedback decides.
- To check a state or try an idea without touching the design, use get_screenshot with \`options\` or \`html\`: nothing is saved.

## Building fast
- New boards: write their html directly in publish_boards, so the user sees them being built. HTML prepared in a file or generated by a script stays invisible until the end.
- Variants of one screen: put the css, data and js they have in common in \`shared\`; each board then holds only its difference.
- Small board or touch-up: one publish_boards call with every board it changes. Never split a touch-up into parts.
- Several boards: publish \`shared\` (the css/js they have in common) with the first board, then one subagent per board. \`shared\` replaces the css or js you pass and goes into interactive boards before their own <head>; a board opts out with \`shared: false\`. Shared js runs in <head>: wait for DOMContentLoaded to touch the page.
- One large interactive board, new or mostly redone: publish its skeleton with \`<!--part:ID Label--><!--/part:ID-->\` markers (ids a-z, 0-9, "-"; not nested), each inside an element that already has the part's final size; then write_part one part at a time, or one subagent per part. Each part wraps its own <script> in a function and puts on window only what onclick attributes need.
- A part styles only what is inside it, never the element that holds it, html or body, and reuses no id of the skeleton. Whatever the warnings say, the main agent always looks at the final image before giving the title. Close every tag you open.
- Subagents get fileId, board and part ids, write only those and never create designs. The main agent then looks at the final render (get_screenshot) and gives the title (publish_boards with just fileId and title).
- Touching up a large interactive board: get_tree_summary (with \`part\` for one part) gives htmlPath; make small edits to that file and publish it back with htmlPath, without resending the HTML.
- htmlPath reads a file of the project, local:// or the temp folder: edit the file and publish it again instead of resending the HTML.
- Put visible content in real HTML and behaviour in scripts, when it costs nothing extra.`;
var FALLBACK_WEB = `## No style found in this project: Studio's starting point
Tell the user in one sentence that you found no style and started from a neutral base. It is temporary: once a design is approved, that becomes the project's identity.
Look (after shadcn/ui, MIT):
- Neutral tokens, light and dark: --background oklch(1 0 0) / oklch(0.145 0 0); --foreground oklch(0.145 0 0) / oklch(0.985 0 0); --card oklch(1 0 0) / oklch(0.205 0 0); --primary oklch(0.205 0 0) / oklch(0.922 0 0); --primary-foreground oklch(0.985 0 0) / oklch(0.205 0 0); --muted oklch(0.97 0 0) / oklch(0.269 0 0); --muted-foreground oklch(0.556 0 0) / oklch(0.708 0 0); --border oklch(0.922 0 0) / oklch(1 0 0 / 10%); --destructive oklch(0.577 0.245 27.325) / oklch(0.704 0.191 22.216); --radius 10px.
- System sans-serif, 14px controls and body, 4px spacing grid, 36px controls, 1px borders, one primary action per view.
Quality (after Vercel's Web Interface Guidelines, MIT):
- Visible focus, labels on every field, errors next to the field with the way out, destructive actions confirmed or undoable, specific button labels, tabular numbers in columns, long text that truncates or wraps, reduced motion respected.
Character, only for sites, landing pages, brands or when the user wants something original (after Anthropic's frontend-design skill, Apache 2.0):
- Take palette, type and imagery from the subject itself; one deliberate idea carried through; type with personality; motion only where it draws attention. The neutral look above does not apply there.`;
var FALLBACK_NATIVE = {
  apple: "Follow Apple's Human Interface Guidelines: system font and Dynamic Type, system colors in light and dark, standard navigation, lists, sheets and controls at their native sizes, 44pt targets.",
  android: "Follow Material 3: Roboto, tonal color roles in light and dark, standard app bars, navigation, lists and buttons, 48dp targets."
};
function buildGuide(root, mainRoot) {
  const rulesFile = rulesPath(root, mainRoot);
  const rules = readRules(rulesFile);
  const design = projectDoc(root, "DESIGN.md");
  const product = projectDoc(root, "PRODUCT.md");
  const style = projectStyle(root);
  const parts = ["# Design guide for this project", "Priority: 1) what the user asks and their preferences; 2) DESIGN.md and PRODUCT.md; 3) the project's real style; 4) Studio's base. Leave the project's style only when the user asks for it, and say where you did."];
  if (rules?.trim()) parts.push(`## User preferences and translation rules (${rulesFile})
${rules.replace(RULES_HEADER, "").trim()}`);
  const docs = [design, product].filter((doc) => doc !== null);
  if (docs.length) {
    parts.push(`## Project documents: follow them
If the code differs from DESIGN.md, DESIGN.md wins: tell the user about the difference. A later section that says it prevails, prevails.
${docs.map((doc) => describeDoc(root, doc)).join("\n\n")}`);
  }
  if (style.hasUi) {
    parts.push(
      `## Real style of the project
${design ? "For what DESIGN.md does not cover, match" : "There is no DESIGN.md: match"} the existing interface exactly: tokens, fonts, sizes, components, icons. Read these first${style.sources.length ? `:
${style.sources.map((file) => `- ${file}`).join("\n")}` : ", starting from the screen closest to the request."}`
    );
  } else if (!design) {
    parts.push(style.platform === "web" ? FALLBACK_WEB : `## No style found in this project: Studio's starting point
Tell the user you found no style and started from the platform's conventions. ${FALLBACK_NATIVE[style.platform]}`);
  }
  parts.push(BASE);
  if (!rules?.includes(SECTIONS.translation.title)) {
    parts.push(`## Translation rules: missing
With the first design of this project, write them with design_rules (section "translation"): how prototype elements and tokens become this app's components, styles and states, taken from the sources. Ask the user only what the sources don't settle, once.`);
  }
  parts.push('When the user states a lasting taste ("filled chips, not underlined links"), propose saving it as a preference and call design_rules once they agree.');
  return parts.join("\n\n");
}
function documentAdvice(root, mainRoot) {
  const design = projectDoc(root, "DESIGN.md");
  const product = projectDoc(root, "PRODUCT.md");
  const old = [join(root, ".omp", "preview.md"), join(mainRoot, ".omp", "preview.md")].find((path) => existsSync(path));
  return [
    "The approved design is now a reference. Compare it with the project's documents and offer the user, in one short question with separate choices, only the updates that apply. Wait for consent to change those documents, not to implement an already approved design:",
    `- ${design ? `update ${design}: name the sections that no longer match` : "create DESIGN.md from the approved design: tokens, type, components, states"}`,
    `- ${product ? `update ${product}, only if the design changes what the product is or how it presents itself` : "create PRODUCT.md, only if there is something to say about users and purpose"}`,
    ...old ? [`- remove ${old}: an old copy of the documents that Studio no longer uses. First look for lines the user added that are in no document, and offer to keep them as preferences`] : []
  ].join("\n");
}

// extensions/design/turn.ts
var MAIN = /* @__PURE__ */ Symbol.for("omp-studio.design-main-session");
function rememberMainSession(session) {
  if (session) globalThis[MAIN] = session;
}
function mainSession() {
  return globalThis[MAIN];
}
function isAskAnswer(entry) {
  if (entry.type === "custom_message") return entry.customType === "studio-ask-answer";
  const message = entry.message;
  if (entry.type !== "message" || message?.role !== "toolResult" || message.toolName !== "ask" || message.isError) return false;
  const details = message.details;
  if (details?.timedOut || details?.results?.some((result) => result.timedOut)) return false;
  return details?.answers?.length !== 0 || details.delegated !== void 0;
}
function currentTurn(own, promptLimit = 80) {
  const session = mainSession() ?? own;
  const entries = session?.getBranch?.() ?? [];
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    const message = entry.message;
    const user = entry.type === "message" && message?.role === "user" && (!message.attribution || message.attribution === "user");
    if (!user && !isAskAnswer(entry)) continue;
    const content = user ? message.content : void 0;
    const text2 = typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => part?.text ?? "").join(" ") : "";
    const turnSession = session?.getSessionId?.() ?? "";
    const since = entry.timestamp === void 0 ? NaN : new Date(entry.timestamp).getTime();
    return { turn: `${turnSession}:${entry.id ?? index}`, turnSession, prompt: promptLine(text2, promptLimit) || void 0, since: Number.isNaN(since) ? void 0 : since };
  }
  return {};
}

// extensions/design/store.ts
import { execFileSync as execFileSync2 } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync as existsSync2, mkdirSync as mkdirSync2, readdirSync as readdirSync2, readFileSync as readFileSync2, realpathSync, renameSync as renameSync2, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync as writeFileSync2 } from "node:fs";
import { basename, dirname as dirname2, isAbsolute, join as join2, relative, resolve } from "node:path";

// src/lib/design/folder.ts
var MANIFEST = "openpaper.json";
var FORMAT = "openpaper-design";
var FORMAT_VERSION = 1;
var TOKENS = "tokens.json";
var COMMENTS = "comments.json";
var README = "README.md";
var GITATTRIBUTES = ".gitattributes";
var PAGES_DIR = "pages";
var README_MARKER = "<!-- Written by OMP Studio. Remove this line to keep your own text here. -->";
var ATTRIBUTES = `# Written by OMP Studio: design files stay LF on every computer.
*.json text eol=lf
`;
var NODE_KEYS = [
  "id",
  "component",
  "label",
  "labelIsModified",
  "parentId",
  "isVisible",
  "isLocked",
  "textValue",
  "textRuns",
  "src",
  "svg",
  "html",
  "attrs",
  "props",
  "imageGeneration",
  "styles",
  "children"
];
function orderedNode(node) {
  const out = {};
  const record = node;
  for (const key of NODE_KEYS) if (record[key] !== void 0) out[key] = record[key];
  for (const [key, value] of Object.entries(record)) if (!(key in out) && value !== void 0) out[key] = value;
  return out;
}
var json = (value) => JSON.stringify(value, null, 2) + "\n";
var WINDOWS_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
function sha1Hex(text2) {
  const bytes2 = new TextEncoder().encode(text2);
  const length = bytes2.length;
  const words = new Uint32Array(((length + 8 >> 6) + 1) * 16);
  for (let i = 0; i < length; i++) words[i >> 2] |= bytes2[i] << 24 - i % 4 * 8;
  words[length >> 2] |= 128 << 24 - length % 4 * 8;
  words[words.length - 1] = length * 8;
  let [h0, h1, h2, h3, h4] = [1732584193, 4023233417, 2562383102, 271733878, 3285377520];
  const w = new Uint32Array(80);
  const rotl = (x, n) => x << n | x >>> 32 - n;
  for (let block = 0; block < words.length; block += 16) {
    for (let t = 0; t < 16; t++) w[t] = words[block + t];
    for (let t = 16; t < 80; t++) w[t] = rotl(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1);
    let [a, b, c2, d, e4] = [h0, h1, h2, h3, h4];
    for (let t = 0; t < 80; t++) {
      const f3 = t < 20 ? b & c2 | ~b & d : t < 40 ? b ^ c2 ^ d : t < 60 ? b & c2 | b & d | c2 & d : b ^ c2 ^ d;
      const k4 = t < 20 ? 1518500249 : t < 40 ? 1859775393 : t < 60 ? 2400959708 : 3395469782;
      const temp = rotl(a, 5) + f3 + e4 + k4 + w[t] >>> 0;
      e4 = d;
      d = c2;
      c2 = rotl(b, 30) >>> 0;
      b = a;
      a = temp;
    }
    h0 = h0 + a >>> 0;
    h1 = h1 + b >>> 0;
    h2 = h2 + c2 >>> 0;
    h3 = h3 + d >>> 0;
    h4 = h4 + e4 >>> 0;
  }
  return [h0, h1, h2, h3, h4].map((h) => h.toString(16).padStart(8, "0")).join("");
}
function pageFile(pageId) {
  const safe = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(pageId) && !WINDOWS_DEVICE.test(pageId);
  return `${PAGES_DIR}/${safe ? pageId : `page-${sha1Hex(pageId).slice(0, 12)}`}.json`;
}
function nodesByPage(doc) {
  const seen2 = /* @__PURE__ */ new Set();
  const pages = /* @__PURE__ */ new Map();
  for (const page of Object.values(doc.pages)) {
    const list = [];
    const visit = (id) => {
      const node = doc.nodes[id];
      if (!node || seen2.has(id)) return;
      seen2.add(id);
      list.push(orderedNode(node));
      for (const child of node.children) visit(child);
    };
    visit(page.rootId);
    pages.set(page.id, list);
  }
  const unplaced = Object.values(doc.nodes).filter((n) => !seen2.has(n.id)).map(orderedNode);
  return { pages, unplaced };
}
function designFiles(doc, id = doc.id) {
  const files = /* @__PURE__ */ new Map();
  const { pages, unplaced } = nodesByPage(doc);
  const listed = new Set(doc.pageList.map((p4) => p4.id));
  const manifestPages = [];
  for (const item of doc.pageList) {
    if (item.type === "divider") manifestPages.push({ type: "divider", id: item.id });
    else if (doc.pages[item.id]) manifestPages.push({ type: "page", ...doc.pages[item.id] });
  }
  for (const page of Object.values(doc.pages)) if (!listed.has(page.id)) manifestPages.push({ type: "page", ...page, unlisted: true });
  const manifest = {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    schemaVersion: doc.schemaVersion,
    id,
    name: doc.name,
    createdAt: doc.createdAt,
    pages: manifestPages,
    ...unplaced.length ? { unplacedNodes: unplaced } : {}
  };
  files.set(MANIFEST, json(manifest));
  for (const [pageId, nodes] of pages) files.set(pageFile(pageId), json({ page: pageId, nodes }));
  const keyframes = doc.keyframes ?? [];
  if (doc.tokens.length || keyframes.length) files.set(TOKENS, json({ tokens: doc.tokens, keyframes }));
  const threads = Object.values(doc.comments).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const users = doc.users ?? {};
  if (threads.length || Object.keys(users).length) files.set(COMMENTS, json({ threads, users }));
  return files;
}
function readmeFor(doc) {
  const pages = doc.pageList.filter((p4) => p4.type === "page" && doc.pages[p4.id]).map((p4) => doc.pages[p4.id].name);
  return [
    `# ${doc.name}`,
    "",
    `A Studio Design prototype${pages.length ? ` with ${pages.length === 1 ? "one page" : `${pages.length} pages`}: ${pages.join(", ")}` : ""}.`,
    "",
    `The folder uses [OpenPaper](https://github.com/arshit09/OpenPaper)'s design format: each page's layers are in`,
    `\`${PAGES_DIR}/\` and \`${MANIFEST}\` lists the pages in order. Its Git history holds every version.`,
    "",
    README_MARKER,
    ""
  ].join("\n");
}
function parseDesign(read, opts = {}) {
  const raw = read(MANIFEST);
  if (raw === void 0) throw new Error(`No ${MANIFEST} here: this isn't a design folder.`);
  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch {
    throw new Error(`${MANIFEST} isn't valid JSON.`);
  }
  if (manifest?.format !== FORMAT) throw new Error(`${MANIFEST} isn't an OpenPaper design.`);
  if (manifest.formatVersion > FORMAT_VERSION) throw new Error("This design was saved by a newer format version.");
  const nodes = {};
  const pages = {};
  const pageList = [];
  for (const entry of manifest.pages ?? []) {
    if (entry.type === "divider") {
      pageList.push({ type: "divider", id: entry.id });
      continue;
    }
    const { type: _type, unlisted, ...page } = entry;
    pages[page.id] = page;
    if (!unlisted) pageList.push({ type: "page", id: page.id });
    const text2 = read(pageFile(page.id));
    if (text2 === void 0) continue;
    const file = JSON.parse(text2);
    for (const node of file.nodes ?? []) nodes[node.id] = node;
  }
  for (const node of manifest.unplacedNodes ?? []) nodes[node.id] = node;
  const tokensText = read(TOKENS);
  const tokens = tokensText ? JSON.parse(tokensText) : {};
  const commentsText = read(COMMENTS);
  const comments = commentsText ? JSON.parse(commentsText) : {};
  return loadDocument({
    schemaVersion: manifest.schemaVersion ?? SCHEMA_VERSION,
    id: manifest.id,
    name: manifest.name,
    createdAt: manifest.createdAt,
    updatedAt: opts.updatedAt ?? (/* @__PURE__ */ new Date()).toISOString(),
    pageList,
    pages,
    nodes,
    tokens: tokens.tokens ?? [],
    keyframes: tokens.keyframes ?? [],
    comments: Object.fromEntries((comments.threads ?? []).map((t) => [t.id, t])),
    users: comments.users ?? {},
    counters: countersFor(nodes, pages)
  });
}
function isDesignPath(path) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name.startsWith(".")) return false;
  return path === MANIFEST || path === TOKENS || path === COMMENTS || path === PAGES_DIR || path.startsWith(`${PAGES_DIR}/`);
}
function isStudioPath(path) {
  return /^studio\/[a-z][a-z-]*\.json$/.test(path);
}
function changeLabel(path, doc) {
  if (path === MANIFEST) return "Page list and file name";
  if (path === TOKENS) return "Tokens and animations";
  if (path === COMMENTS) return "Comments";
  if (path === README) return "Readme";
  if (path === GITATTRIBUTES) return "Git settings";
  if (isStudioPath(path)) return "Board details";
  if (path.startsWith(`${PAGES_DIR}/`)) {
    const page = doc && Object.values(doc.pages).find((p4) => pageFile(p4.id) === path);
    return page ? `Page \u201C${page.name}\u201D` : "A page";
  }
  return path;
}

// extensions/design/store.ts
var StoreError = class extends Error {
};
var REF_PREFIX = "refs/studio/design/";
var DESIGN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
var IDENTITY = "OMP Studio <studio-design@omp.local>";
var GIT_ENV = { GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };
function runGit(gitDir, cwd, args, input) {
  try {
    return execFileSync2("git", [...gitDir ? [`--git-dir=${gitDir}`] : [], "-c", "core.quotepath=false", ...args], {
      cwd,
      env: { ...process.env, ...GIT_ENV },
      input,
      maxBuffer: 256 << 20,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
  } catch (error) {
    const stderr = error.stderr?.toString("utf8").trim();
    throw new StoreError(stderr || error.message);
  }
}
function writeAtomic(path, content) {
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync2(tmp, content, "utf8");
  try {
    renameSync2(tmp, path);
  } catch {
    try {
      unlinkSync(path);
    } catch {
    }
    renameSync2(tmp, path);
  }
}
function readText(path) {
  try {
    return readFileSync2(path, "utf8");
  } catch {
    return void 0;
  }
}
function studioHome(env) {
  if (process.platform === "win32" && env.LOCALAPPDATA) return join2(env.LOCALAPPDATA, "omp-studio");
  if (env.HOME) return join2(env.HOME, ".omp-studio");
  throw new StoreError("Cannot find Studio's data folder (HOME is not set).");
}
function projectGit(cwd) {
  try {
    const out = runGit(null, cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]).toString("utf8").trim().split("\n");
    const worktree = resolve(out[0].trim());
    const commonDir = resolve(out[1].trim());
    let mainRoot = dirname2(commonDir);
    if (basename(commonDir) !== ".git") {
      try {
        const first = runGit(null, cwd, ["worktree", "list", "--porcelain"]).toString("utf8").split("\n").find((line) => line.startsWith("worktree "));
        if (first) mainRoot = resolve(first.slice("worktree ".length).trim());
      } catch {
      }
    }
    return { worktree, commonDir, mainRoot };
  } catch {
    return null;
  }
}
function projectKey(cwd, git) {
  const root = git?.mainRoot ?? realpathSync(resolve(cwd));
  const normalized = root.replace(/\\/g, "/").replace(/^\/\/\?\//, "").replace(/\/+$/, "").toLowerCase();
  return `p-${createHash("sha256").update(normalized).digest("hex").slice(0, 16)}`;
}
function projectRoots(cwd) {
  const git = projectGit(cwd);
  return { root: git?.worktree ?? resolve(cwd), mainRoot: git?.mainRoot ?? resolve(cwd), gitDir: git?.commonDir ?? null };
}
function configIn(studioDir) {
  const text2 = readText(join2(studioDir, "config.json"));
  if (!text2) return { mode: "studio" };
  try {
    const raw = JSON.parse(text2);
    if (raw.mode === "project" && typeof raw.folder === "string" && raw.folder.trim()) return { mode: "project", folder: raw.folder };
  } catch {
  }
  return { mode: "studio" };
}
var LOCK_STALE_MS = 6e4;
var LOCK_WAIT_MS = 15e3;
var lockSleeper = new Int32Array(new SharedArrayBuffer(4));
function acquireStoreLock(dir) {
  const path = join2(dir, "store.lock");
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (; ; ) {
    try {
      mkdirSync2(path);
      return () => {
        try {
          rmdirSync(path);
        } catch {
        }
      };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        if (Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS) {
          rmSync(path, { recursive: true, force: true });
          continue;
        }
      } catch {
      }
      if (Date.now() >= deadline) throw new StoreError("The design archive is busy. Try again in a moment.");
      Atomics.wait(lockSleeper, 0, 0, 25);
    }
  }
}
var WORKING_FILE = "working.json";
var WORKING_TTL_MS = 9e4;
var WORKING_BEAT_MS = 3e4;
var WORKING = /* @__PURE__ */ Symbol.for("omp-studio.design-working");
var workingState = () => globalThis[WORKING] ??= { sessions: /* @__PURE__ */ new Map() };
function writeWorking(dir, sessionId) {
  const path = join2(dir, WORKING_FILE);
  const now = Date.now();
  let others = [];
  try {
    others = JSON.parse(readText(path) ?? "[]").filter((entry) => entry.sessionId !== sessionId && entry.expires > now);
  } catch {
  }
  const own = workingState().sessions.get(sessionId);
  const mine = [...own?.dirs.get(dir) ?? []].map((designId) => ({ designId, sessionId, turn: own.turn, expires: now + WORKING_TTL_MS }));
  writeAtomic(path, JSON.stringify([...others, ...mine]));
}
function rewriteWorking(dirs, sessionId) {
  for (const dir of dirs) {
    try {
      const release = acquireStoreLock(dir);
      try {
        writeWorking(dir, sessionId);
      } finally {
        release();
      }
    } catch {
    }
  }
}
function markWorking(dir, designId, sessionId, turn) {
  const state = workingState();
  let own = state.sessions.get(sessionId);
  if (!own) state.sessions.set(sessionId, own = { turn, dirs: /* @__PURE__ */ new Map() });
  own.turn = turn;
  let designs = own.dirs.get(dir);
  if (!designs) own.dirs.set(dir, designs = /* @__PURE__ */ new Set());
  designs.add(designId);
  try {
    writeWorking(dir, sessionId);
  } catch {
  }
  if (!state.timer) {
    state.timer = setInterval(() => {
      for (const [id, session] of state.sessions) rewriteWorking(session.dirs.keys(), id);
    }, WORKING_BEAT_MS);
    state.timer.unref?.();
  }
}
function followWorking(sessionId, turnNow) {
  const own = workingState().sessions.get(sessionId);
  if (!own) return;
  const turn = turnNow();
  if (!turn || turn === own.turn) return;
  own.turn = turn;
  rewriteWorking(own.dirs.keys(), sessionId);
}
function endWorking(sessionId) {
  const state = workingState();
  for (const id of sessionId === void 0 ? [...state.sessions.keys()] : [sessionId]) {
    const own = state.sessions.get(id);
    if (!own) continue;
    state.sessions.delete(id);
    rewriteWorking(own.dirs.keys(), id);
  }
  if (state.sessions.size === 0 && state.timer) {
    clearInterval(state.timer);
    state.timer = void 0;
  }
}
function resolveWithSymlinks(target) {
  let current = target;
  const missing = [];
  for (; ; ) {
    try {
      let real = realpathSync(current);
      for (let index = missing.length - 1; index >= 0; index--) real = join2(real, missing[index]);
      return real;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = dirname2(current);
      if (parent === current) throw error;
      missing.push(basename(current));
      current = parent;
    }
  }
}
function checkedFolder(worktree, folder) {
  const raw = (folder ?? "").trim().replace(/\\/g, "/");
  const bad = () => new StoreError(`"${folder}" isn't a folder inside the project.`);
  if (!raw || raw.startsWith("/") || raw.includes(":") || isAbsolute(raw)) throw bad();
  const parts = [];
  for (const part of raw.split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." || part.toLowerCase() === ".git") throw bad();
    parts.push(part);
  }
  if (parts.length === 0) throw bad();
  const rel2 = parts.join("/");
  const abs2 = resolve(worktree, ...parts);
  let rootReal;
  let insideReal;
  try {
    rootReal = realpathSync(resolve(worktree));
    insideReal = resolveWithSymlinks(abs2);
  } catch {
    throw bad();
  }
  const inside = relative(rootReal, insideReal);
  if (!inside || inside.startsWith("..") || isAbsolute(inside) || inside.replace(/\\/g, "/").split("/").some((part) => part.toLowerCase() === ".git")) {
    throw bad();
  }
  return { abs: abs2, rel: rel2 };
}
function checkId(id) {
  if (!DESIGN_ID.test(id)) throw new StoreError(`Invalid fileId "${id}". Use letters, digits, "-" and "_" (create_file returns one).`);
  return id;
}
function writeLatest(dir, { doc, studio }) {
  mkdirSync2(join2(dir, PAGES_DIR), { recursive: true });
  const files = new Map([...designFiles(doc), ...studio]);
  const readme = readText(join2(dir, README));
  if (readme === void 0 || readme.includes(README_MARKER)) files.set(README, readmeFor(doc));
  if (readText(join2(dir, GITATTRIBUTES)) === void 0) files.set(GITATTRIBUTES, ATTRIBUTES);
  for (const [rel2, content] of files) {
    const path = join2(dir, ...rel2.split("/"));
    if (readText(path) === content) continue;
    mkdirSync2(dirname2(path), { recursive: true });
    writeAtomic(path, content);
  }
  for (const name of readdirSync2(join2(dir, PAGES_DIR))) {
    if (name.endsWith(".json") && !files.has(`${PAGES_DIR}/${name}`)) rmSync(join2(dir, PAGES_DIR, name), { force: true });
  }
  for (const rel2 of [TOKENS, COMMENTS, BOARDS_FILE, SPEC_FILE, SHARED_FILE]) if (!files.has(rel2)) rmSync(join2(dir, rel2), { force: true });
}
var MAX_DESIGN_BYTES = 192 << 20;
var bytes = (text2) => Buffer.byteLength(text2, "utf8");
function openStore(cwd, env = process.env) {
  const git = projectGit(cwd);
  const studioDir = join2(studioHome(env), "design", projectKey(cwd, git));
  mkdirSync2(studioDir, { recursive: true });
  const config = configIn(studioDir);
  let gitDir;
  let latestDir = null;
  if (config.mode === "project") {
    if (!git) throw new StoreError("This project is set to keep design versions in its Git repository, but it has none.");
    gitDir = git.commonDir;
    latestDir = checkedFolder(git.worktree, config.folder).abs;
  } else {
    gitDir = join2(studioDir, "versions.git");
    if (!existsSync2(join2(gitDir, "HEAD"))) {
      mkdirSync2(gitDir, { recursive: true });
      runGit(null, studioDir, ["init", "--bare", "-q", gitDir]);
    }
  }
  function resolveCurrent() {
    const current = configIn(studioDir);
    if (current.mode === "project") {
      if (!git) throw new StoreError("This project is set to keep design versions in its Git repository, but it has none.");
      return { gitDir: git.commonDir, latestDir: checkedFolder(git.worktree, current.folder).abs };
    }
    const dir = join2(studioDir, "versions.git");
    if (!existsSync2(join2(dir, "HEAD"))) {
      mkdirSync2(dir, { recursive: true });
      runGit(null, studioDir, ["init", "--bare", "-q", dir]);
    }
    return { gitDir: dir, latestDir: null };
  }
  function ops(targetGitDir) {
    const at = (...args) => runGit(targetGitDir, studioDir, args);
    const ref = (id) => `${REF_PREFIX}${checkId(id)}`;
    const tip = (id) => {
      const name = ref(id);
      try {
        return at("rev-parse", "--verify", "-q", `${name}^{commit}`).toString("utf8").trim() || null;
      } catch {
        return null;
      }
    };
    function readAt(rev) {
      const paths = at("ls-tree", "-r", "-z", "--name-only", rev).toString("utf8").split("\0").filter((path) => isDesignPath(path) || isStudioPath(path));
      const data = runGit(targetGitDir, studioDir, ["cat-file", "--batch"], paths.map((p4) => `${rev}:${p4}`).join("\n") + "\n");
      const texts = /* @__PURE__ */ new Map();
      let pos = 0;
      for (const path of paths) {
        const eol = data.indexOf(10, pos);
        const header2 = data.subarray(pos, eol).toString("utf8");
        pos = eol + 1;
        const size = Number(/ (\d+)$/.exec(header2)?.[1] ?? -1);
        if (size < 0) continue;
        texts.set(path, data.subarray(pos, pos + size).toString("utf8"));
        pos += size + 1;
      }
      return { doc: parseDesign((path) => texts.get(path)), studio: new Map([...texts].filter(([path]) => isStudioPath(path))), files: texts };
    }
    function history(id, limit, skip = 0) {
      const trailer = (key) => `%(trailers:key=Studio-${key},valueonly,separator=)`;
      const format = ["%H", "%h", "%s", "%cI", ...["Session", "Tool-Call", "Turn", "Prompt", "Title", "Dropped", "Event", "Subagent"].map(trailer)].join("%x1f") + "%x1e";
      let known = {};
      try {
        known = JSON.parse(readText(join2(studioDir, "turns.json")) ?? "{}");
      } catch {
      }
      return at("log", `--max-count=${limit}`, `--skip=${skip}`, `--format=${format}`, ref(id)).toString("utf8").split("").map((row) => row.trim()).filter(Boolean).map((row) => {
        const [hash, short, subject, date, ...rest] = row.split("");
        const [sessionId, toolCallId, turn, prompt, title, dropped, event, sub] = rest.map((value) => value.trim() || null);
        const old = known[hash];
        return {
          hash,
          short,
          subject,
          date,
          sessionId: sessionId ?? null,
          toolCallId: toolCallId ?? null,
          turn: turn ?? old?.turn ?? null,
          prompt: prompt ?? (old?.prompt ? promptLine(old.prompt) : null),
          title: title ?? null,
          dropped: dropped ?? null,
          event: parseEvent(event),
          sub: Boolean(sub)
        };
      });
    }
    function version(id, head, rev) {
      if (!/^[0-9a-f]{4,64}$/i.test(rev)) throw new StoreError(`"${rev}" isn't a version hash.`);
      const full = at("rev-parse", "--verify", "-q", `${rev}^{commit}`).toString("utf8").trim();
      try {
        at("merge-base", "--is-ancestor", full, head);
      } catch {
        throw new StoreError(`Version ${rev} isn't in the history of "${id}".`);
      }
      const { doc, studio } = readAt(full);
      return { doc, studio };
    }
    return { at, ref, tip, readAt, history, version };
  }
  const initial = ops(gitDir);
  return {
    mode: config.mode,
    studioDir,
    latestDir,
    list() {
      return initial.at("for-each-ref", "--format=%(refname)", REF_PREFIX).toString("utf8").split("\n").map((line) => line.trim().slice(REF_PREFIX.length)).filter((id) => DESIGN_ID.test(id)).sort();
    },
    exists(id) {
      return initial.tip(id) !== null;
    },
    read(id, rev) {
      return this.state(id, rev).doc;
    },
    state(id, rev) {
      const head = initial.tip(id);
      if (!head) throw new StoreError(`File not found: "${id}".`);
      if (rev !== void 0) return initial.version(id, head, rev);
      const { doc, studio } = initial.readAt(head);
      return { doc, studio };
    },
    save(id, doc, origin) {
      return this.update(id, (current) => ({ state: { doc, studio: current?.studio ?? /* @__PURE__ */ new Map() }, origin, result: null })).version;
    },
    update(id, change) {
      const release = acquireStoreLock(studioDir);
      try {
        const current = resolveCurrent();
        const archive = ops(current.gitDir);
        const parent = archive.tip(id);
        const old = parent ? archive.readAt(parent) : null;
        const { state, origin, result, committed } = change(old && { doc: old.doc, studio: old.studio }, {
          head: parent,
          state: (rev) => archive.version(id, parent, rev),
          history: (limit) => parent ? archive.history(id, limit) : []
        });
        const files = new Map([...designFiles(state.doc), ...state.studio]);
        const before = old?.files ?? /* @__PURE__ */ new Map();
        const changed = [.../* @__PURE__ */ new Set([...files.keys(), ...before.keys()])].filter((path) => files.get(path) !== before.get(path));
        if (parent && !changed.length && !origin.event && !origin.retitle?.()) return { version: null, state, result };
        if (origin.turn && origin.turnSession) markWorking(studioDir, id, origin.turnSession, origin.turn);
        const labels = [...new Set(changed.map((path) => changeLabel(path, state.doc)))];
        const line = (text2) => text2.replace(/\s+/g, " ").trim();
        const trailers = [
          origin.tool && `Studio-Tool: ${origin.tool}`,
          origin.sessionId && `Studio-Session: ${origin.sessionId}`,
          origin.toolCallId && `Studio-Tool-Call: ${origin.toolCallId}`,
          origin.turn && `Studio-Turn: ${origin.turn}`,
          origin.prompt && `Studio-Prompt: ${line(origin.prompt)}`,
          origin.title && `Studio-Title: ${line(origin.title)}`,
          origin.dropped && `Studio-Dropped: ${line(origin.dropped)}`,
          origin.event && `Studio-Event: ${JSON.stringify(origin.event)}`,
          origin.sub && "Studio-Subagent: 1"
        ].filter(Boolean);
        const message = [line(origin.summary), "", ...labels.length ? [`Changed: ${labels.join(", ")}`, ""] : [], ...trailers, ""].join("\n");
        const size = [...files.values()].reduce((sum, text2) => sum + bytes(text2), 0);
        if (size > MAX_DESIGN_BYTES) throw new StoreError(`The design would be ${Math.round(size / (1 << 20))} MB, over the ${MAX_DESIGN_BYTES >> 20} MB limit: it could not be read back.`);
        const now = Math.floor(Date.now() / 1e3);
        let stream = `commit ${archive.ref(id)}
mark :1
committer ${IDENTITY} ${now} +0000
data ${bytes(message)}
${message}
`;
        if (parent) stream += `from ${parent}
`;
        for (const path of changed) {
          const text2 = files.get(path);
          stream += text2 === void 0 ? `D ${path}
` : `M 100644 inline ${path}
data ${bytes(text2)}
${text2}
`;
        }
        stream += "\nget-mark :1\ndone\n";
        const hash = runGit(current.gitDir, studioDir, ["fast-import", "--quiet", "--done", "--date-format=raw"], stream).toString("utf8").trim();
        committed?.(hash);
        if (current.latestDir) writeLatest(join2(current.latestDir, id), state);
        return { version: hash, state, result };
      } finally {
        release();
      }
    },
    claims(id) {
      try {
        const raw = JSON.parse(readText(join2(studioDir, "claims.json")) ?? "[]");
        return raw.filter((claim) => claim.designId === id && claim.expires > Date.now());
      } catch {
        return [];
      }
    },
    history(id, limit = 20, skip = 0) {
      return initial.tip(id) ? initial.history(id, limit, skip) : [];
    },
    renderDir(id) {
      return join2(studioDir, "render", checkId(id));
    }
  };
}

// extensions/design/snapshot.ts
import { createHash as createHash2 } from "node:crypto";
import { mkdirSync as mkdirSync3, readFileSync as readFileSync3, renameSync as renameSync3, rmdirSync as rmdirSync2, rmSync as rmSync2, statSync as statSync2, unlinkSync as unlinkSync2, utimesSync, writeFileSync as writeFileSync3 } from "node:fs";
import { join as join3 } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
function writeAtomic2(path, content) {
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync3(tmp, content, "utf8");
  try {
    renameSync3(tmp, path);
  } catch {
    try {
      unlinkSync2(path);
    } catch {
    }
    renameSync3(tmp, path);
  }
}
function exchangeDir(env) {
  if (process.platform === "win32" && env.LOCALAPPDATA) return join3(env.LOCALAPPDATA, "omp-studio", "previews");
  if (env.HOME) return join3(env.HOME, ".omp-studio", "previews");
  return null;
}
async function waitForAck(path, timeoutMs, signal, onWait) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !signal?.aborted) {
    try {
      return JSON.parse(readFileSync3(path, "utf8"));
    } catch {
    }
    onWait();
    await sleep(150);
  }
  return null;
}
var QUEUE_MS = 9e4;
var UNANSWERED_MS = 6e4;
function unanswered(mark) {
  try {
    return Date.now() - statSync2(mark).mtimeMs < UNANSWERED_MS;
  } catch {
    return false;
  }
}
async function captureTurn(base, mark, holdMs, signal) {
  const path = join3(base, "capture.lock");
  const deadline = Date.now() + QUEUE_MS;
  const release = () => {
    try {
      rmdirSync2(path);
    } catch {
    }
  };
  while (!signal?.aborted && !unanswered(mark)) {
    try {
      mkdirSync3(path);
      return release;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    try {
      if (Date.now() - statSync2(path).mtimeMs > holdMs) {
        release();
        continue;
      }
    } catch {
    }
    if (Date.now() >= deadline) break;
    await sleep(100);
  }
  return null;
}
function boardSource(state, frameId, values) {
  const doc = docWithShared(state.doc, parseShared(state.studio.get(SHARED_FILE)));
  return frameSource(doc, frameId, parseBoards(state.studio.get(BOARDS_FILE))[frameId], values);
}
var hashOf = (html) => createHash2("sha1").update(html).digest("hex");
var layoutFile = (store, id, frameId) => join3(store.renderDir(id), `${frameId.replace(/[^A-Za-z0-9_-]/g, "_")}.layout.json`);
async function snapshotFrame(store, id, state, nodeId, origin, opts = {}) {
  const env = opts.env ?? process.env;
  const frame = topLevelOf(state.doc, nodeId);
  const dir = store.renderDir(id);
  mkdirSync3(dir, { recursive: true });
  const fileName = `${opts.draft || opts.values || opts.steps ? "draft-" : ""}${frame.id.replace(/[^A-Za-z0-9_-]/g, "_")}.html`;
  const source = boardSource(state, frame.id, opts.values);
  const html = opts.steps ? withTrial(source, opts.steps) : source;
  const base = exchangeDir(env);
  if (!base) throw new Error("Cannot find Studio's preview exchange folder.");
  mkdirSync3(base, { recursive: true });
  const timeoutMs = opts.timeoutMs ?? (opts.steps ? TRIAL_HOST_MS + 1e3 : 15e3);
  const mark = join3(base, "capture.unanswered");
  const release = await captureTurn(base, mark, timeoutMs + 1e4, opts.signal);
  if (!release) return { ack: null, frame, renderPath: join3(dir, fileName) };
  writeAtomic2(join3(dir, fileName), html);
  const exchangeId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const payload = {
    version: 1,
    id: exchangeId,
    title: origin.title,
    file_path: fileName,
    // La cartella del render e' quella di Studio: il progetto non viene toccato (SD-015).
    cwd: dir,
    session_id: origin.sessionId,
    lane_id: env.OMP_LANE_ID?.trim() || void 0,
    project_id: env.OMP_PROJECT_ID?.trim() || void 0,
    snapshot: true,
    // La corsia mostra il render dentro Studio Design, non nell'anteprima.
    design_id: id,
    tool_call_id: origin.toolCallId,
    created_at: (/* @__PURE__ */ new Date()).toISOString()
  };
  const ackPath = join3(base, `${exchangeId}.ack.json`);
  let ack;
  try {
    if (unanswered(mark)) return { ack: null, frame, renderPath: join3(dir, fileName) };
    writeAtomic2(join3(base, `${exchangeId}.json`), JSON.stringify(payload, null, 2));
    const lock = join3(base, "capture.lock");
    ack = await waitForAck(ackPath, timeoutMs, opts.signal, () => {
      try {
        utimesSync(lock, /* @__PURE__ */ new Date(), /* @__PURE__ */ new Date());
      } catch {
      }
    });
    rmSync2(ackPath, { force: true });
    if (ack) rmSync2(mark, { force: true });
    else if (!opts.signal?.aborted) writeFileSync3(mark, "");
  } finally {
    release();
  }
  if (ack?.layout && !opts.draft && !opts.steps) writeAtomic2(layoutFile(store, id, frame.id), JSON.stringify({ hash: hashOf(html), layout: ack.layout }));
  return { ack, frame, renderPath: join3(dir, fileName) };
}
function knownLayout(store, id, state, pageId) {
  const merged = {};
  let found = false;
  for (const frame of pageFrames(state.doc, pageId)) {
    let cached;
    try {
      cached = JSON.parse(readFileSync3(layoutFile(store, id, frame.id), "utf8"));
    } catch {
      continue;
    }
    if (cached.hash !== hashOf(boardSource(state, frame.id))) continue;
    Object.assign(merged, cached.layout);
    found = true;
  }
  return found ? merged : null;
}

// extensions/design/source.ts
import { createHash as createHash3 } from "node:crypto";
import { mkdirSync as mkdirSync4, readdirSync as readdirSync3, readFileSync as readFileSync4, realpathSync as realpathSync2, rmSync as rmSync3, statSync as statSync3 } from "node:fs";
import { tmpdir as tmpdir2 } from "node:os";
import { basename as basename2, dirname as dirname3, isAbsolute as isAbsolute3, join as join4, relative as relative3, resolve as resolve3, sep as sep2 } from "node:path";

// extensions/design/browser.ts
import { tmpdir } from "node:os";
import { isAbsolute as isAbsolute2, relative as relative2, resolve as resolve2, sep } from "node:path";
import { fileURLToPath } from "node:url";
var boardDirs = /* @__PURE__ */ new Set();
var designing = false;
function noteDesignWork(dir) {
  designing = true;
  if (dir) boardDirs.add(dir);
}
var within = (dir, path) => {
  const rel2 = relative2(dir, path);
  return rel2 === "" || rel2 !== ".." && !rel2.startsWith(`..${sep}`) && !isAbsolute2(rel2);
};
var plain = (path) => resolve2(path).replace(/^\/private(?=\/(tmp|var)\/)/, "");
var OPENS = {
  eval: /\bbrowser\s*\.\s*open\b|\.\s*goto\s*\(|\b(playwright|puppeteer)\b/,
  bash: /\b(playwright|puppeteer|chrome|chromium|webkit|firefox|safari|xdg-open)\b|(^|[;&|]\s*)open\s/im
};
function filesIn(tool, code) {
  const found = [...code.matchAll(/file:\/\/[^\s"'`)]*/g)].map(([url]) => {
    try {
      return fileURLToPath(url);
    } catch {
      return "";
    }
  });
  if (tool === "bash") found.push(...[...code.matchAll(/(?:^|[\s"'=])(\/[^\s"'`;|&]+\.html?)\b/g)].map((match) => match[1]));
  return found.filter((path) => /\.html?$/i.test(path) || path.includes("${") || path.includes("{"));
}
function boardInBrowser(event, studioDir) {
  const tool = String(event.toolName ?? "");
  const input = event.input ?? {};
  const code = String((tool === "eval" ? input.code : input.command) ?? "");
  if (!designing || !OPENS[tool]?.test(code)) return void 0;
  const files = filesIn(tool, code).map(plain);
  if (!files.length) return void 0;
  const roots = [studioDir(), ...boardDirs, tmpdir(), "/tmp"].map(plain);
  const board = files.find((path) => roots.some((root) => within(root, path)));
  if (!board) return void 0;
  return {
    block: true,
    reason: `${board} is a design board: work on it in Studio Design, where the user follows you, instead of your own browser. Publish it with publish_boards, then use try_board to click, type, press keys, scroll, drag, measure and take images, also halfway through an animation. Nothing was opened.`
  };
}

// extensions/design/source.ts
var MAX_HTML_BYTES = 8 << 20;
var SOURCE_AGE_MS = 7 * 24 * 60 * 60 * 1e3;
var SOURCE_PREFIX = "source-";
var RENDERED_PREFIX = "rendered-";
function writeSource(dir, session, name, html, rendered = false) {
  mkdirSync4(dir, { recursive: true });
  for (const file of readdirSync3(dir)) {
    if (!file.startsWith(SOURCE_PREFIX) && !file.startsWith(RENDERED_PREFIX)) continue;
    try {
      if (Date.now() - statSync3(join4(dir, file)).mtimeMs > SOURCE_AGE_MS) rmSync3(join4(dir, file), { force: true });
    } catch {
    }
  }
  const path = join4(dir, `${rendered ? RENDERED_PREFIX : SOURCE_PREFIX}${createHash3("sha1").update(session).digest("hex").slice(0, 8)}-${name.replace(/[^A-Za-z0-9_-]/g, "_")}.html`);
  writeAtomic(path, html);
  return path;
}
function artifactsDir(session) {
  return session?.getArtifactsDir?.() || session?.getSessionFile?.()?.replace(/\.jsonl$/, "") || void 0;
}
function realOrNull(path) {
  try {
    return realpathSync2(path);
  } catch {
    return null;
  }
}
function readAllowed(cwd, session, renders, path) {
  const main = artifactsDir(mainSession());
  const own = artifactsDir(session);
  let target;
  if (path.startsWith("local://")) {
    const base = main ?? own;
    if (!base) throw new Error("htmlPath: this session has no local:// folder. Pass a file path.");
    target = join4(base, "local", path.slice("local://".length));
  } else target = isAbsolute3(path) ? path : resolve3(cwd, path);
  const real = realOrNull(target);
  const found = real ? statSync3(real) : null;
  if (!real || !found?.isFile()) throw new Error(`htmlPath: there is no file at ${target}`);
  const { root, mainRoot, gitDir } = projectRoots(cwd);
  const within2 = (dir) => {
    const base = dir && realOrNull(dir);
    if (!base) return false;
    const rel2 = relative3(base, real);
    return rel2 !== "" && rel2 !== ".." && !rel2.startsWith(`..${sep2}`) && !isAbsolute3(rel2);
  };
  if (within2(gitDir) || real.split(sep2).some((part) => part.toLowerCase() === ".git")) throw new Error(`htmlPath: ${path} is inside a Git directory.`);
  const roots = [root, mainRoot, own, main, renders, tmpdir2(), process.platform === "win32" ? void 0 : "/tmp"];
  if (!roots.some(within2)) throw new Error(`htmlPath: ${path} is outside the project, the session folder, the temp folder and the design renders.`);
  if (basename2(real).startsWith(RENDERED_PREFIX) && within2(renders)) {
    throw new Error(`htmlPath: ${path} is the rendered page, with the shared styles already in it: publishing it would duplicate them. Edit the file get_tree_summary returns as htmlPath.`);
  }
  if (found.size > MAX_HTML_BYTES) throw new Error(`htmlPath: ${path} is larger than ${MAX_HTML_BYTES >> 20} MB.`);
  noteDesignWork(within2(root) || within2(mainRoot) ? void 0 : dirname3(real));
  return readFileSync4(real, "utf8");
}
function htmlFrom(cwd, session, renders, input, what) {
  const path = String(input.htmlPath ?? "").trim();
  if (path && input.html !== void 0 && input.html !== "") throw new Error(`${what}: pass html or htmlPath, not both.`);
  const html = path ? readAllowed(cwd, session, renders, path) : String(input.html ?? "");
  if (!html.trim()) throw new Error(`${what} has no html.`);
  return html;
}

// extensions/design/lint.ts
var MARKER2 = /^\s*part:([a-z0-9-]{1,32})(?:\s|$)/;
var CLOSE2 = /^\s*\/part:/;
var GROUPING = /^@(?:media|supports|layer|container|scope|starting-style)\b/i;
var COMBINATORS = /* @__PURE__ */ new Set(["descendant", "child", "adjacent", "sibling", "parent", "column-combinator"]);
var MAX_WARNINGS = 12;
function hits(selector, container) {
  let start = selector.length;
  while (start > 0 && !COMBINATORS.has(selector[start - 1].type)) start--;
  const last2 = selector.slice(start);
  if (last2.some((token) => token.type === "pseudo-element")) return null;
  if (last2.some((token) => token.type === "tag" && (token.name === "html" || token.name === "body") || token.type === "pseudo" && token.name === "root")) return "page";
  if (!container) return null;
  const classes = (container.attribs.class ?? "").split(/\s+/);
  let own = false;
  for (const token of last2) {
    if (token.type !== "attribute") continue;
    if (token.name === "id" && token.action === "equals" && token.value === container.attribs.id) return "container";
    if (token.name === "class" && token.action === "element" && classes.includes(token.value)) own = true;
  }
  if (!own) return null;
  try {
    return is2(container, stringify([selector.filter((token) => token.type !== "pseudo")])) ? "container" : null;
  } catch {
    return null;
  }
}
function* selectors(css) {
  for (const [prelude, body] of cssBlocks(css)) {
    if (prelude.startsWith("@")) {
      if (GROUPING.test(prelude)) yield* selectors(body);
      continue;
    }
    let list;
    try {
      list = parse2(prelude);
    } catch {
      continue;
    }
    for (const selector of list) yield [stringify([selector]), selector];
  }
}
var describe = (element) => `<${element.name}${element.attribs.id ? ` id="${element.attribs.id}"` : element.attribs.class ? ` class="${element.attribs.class}"` : ""}>`;
function partWarnings(html, only) {
  const known = new Set(listParts(html).map((part) => part.id));
  if (!known.size) return [];
  const parts = [];
  const ids = /* @__PURE__ */ new Map();
  const walk = (parent, inside) => {
    let open = inside;
    for (const node of parent.children) {
      if (node instanceof Comment2) {
        const id = MARKER2.exec(node.data)?.[1];
        if (id && known.has(id)) parts.push(open = { id, container: parent instanceof Element2 ? parent : null, elements: [] });
        else if (CLOSE2.test(node.data)) open = inside;
        continue;
      }
      if (!(node instanceof Element2)) continue;
      if (node.attribs.id) ids.set(node.attribs.id, (ids.get(node.attribs.id) ?? 0) + 1);
      open?.elements.push(node);
      if (node.name !== "template") walk(node, open);
    }
  };
  walk(parseDocument(html), null);
  const warnings = /* @__PURE__ */ new Set();
  for (const part of parts) {
    if (only !== void 0 && part.id !== only) continue;
    for (const element of part.elements) {
      const id = element.attribs.id;
      if (id && ids.get(id) > 1) {
        warnings.add(`Part "${part.id}": id="${id}" already exists elsewhere in the board${part.container?.attribs.id === id ? " (on the element that holds the part)" : ""}. Rename yours, or drop the wrapper.`);
      }
      if (element.name !== "style") continue;
      const css = element.children.map((child) => "data" in child ? String(child.data) : "").join("");
      for (const [text2, selector] of selectors(css)) {
        const target = hits(selector, part.container);
        if (!target) continue;
        const what = target === "page" ? "the whole page" : `the element that holds the part (${describe(part.container)})`;
        warnings.add(`Part "${part.id}": the rule "${text2}" styles ${what}, which belongs to the skeleton. Style only what is inside the part; if it needs its own layout, wrap it in an element of yours.`);
      }
    }
  }
  const list = [...warnings];
  return list.length > MAX_WARNINGS ? [...list.slice(0, MAX_WARNINGS), `\u2026and ${list.length - MAX_WARNINGS} more part warnings.`] : list;
}

// extensions/design/guard.ts
import { createHash as createHash4 } from "node:crypto";
import { mkdirSync as mkdirSync5 } from "node:fs";
import { join as join5 } from "node:path";
var sha = (text2) => createHash4("sha1").update(text2).digest("hex");
var GONE = "";
var SHARED_KEYS = ["css", "js"];
var seen = /* @__PURE__ */ new Map();
var keyOf = (ctx, store, id, resource) => [ctx?.sessionManager?.getSessionId?.() ?? "", store.studioDir, id, resource].join("\n");
function boardHtml(doc, boardId2) {
  const node = doc.nodes[boardId2];
  return node?.component === "Embed" ? node.html ?? "" : "";
}
var boardIds = (doc) => doc.nodes[pageRootId(doc)]?.children ?? [];
var boardsOf = ({ doc, studio }) => ({ doc, meta: parseBoards(studio.get(BOARDS_FILE)), own: parseShared(studio.get(SHARED_FILE)).boards });
function addBoard(out, { doc, meta, own }, id) {
  const node = doc.nodes[id];
  if (!node) return;
  const html = boardHtml(doc, id);
  const skeleton = node.component === "Embed" ? { ...doc, nodes: { ...doc.nodes, [id]: { ...node, html: withoutParts(html) } } } : doc;
  out.set(id, sha(JSON.stringify([boardContent(skeleton, id), meta[id] ?? null, own?.[id] === void 0 ? "design" : own[id]])));
  for (const [part, content] of partContents(html)) if (content.trim()) out.set(`${id}#${part}`, sha(content));
}
function addShared(out, { studio }) {
  const shared = parseShared(studio.get(SHARED_FILE));
  for (const key of SHARED_KEYS) if (shared[key]) out.set(`shared.${key}`, sha(shared[key]));
}
function markSeen(ctx, store, id, state, boards) {
  const view = boardsOf(state);
  for (const board of boards) {
    const found = /* @__PURE__ */ new Map();
    addBoard(found, view, board);
    for (const part of partContents(boardHtml(state.doc, board)).keys()) if (!found.has(`${board}#${part}`)) found.set(`${board}#${part}`, GONE);
    for (const [resource, hash] of found) seen.set(keyOf(ctx, store, id, resource), hash);
  }
}
function markPartSeen(ctx, store, id, state, board, part) {
  const content = partContents(boardHtml(state.doc, board)).get(part) ?? "";
  seen.set(keyOf(ctx, store, id, `${board}#${part}`), content.trim() ? sha(content) : GONE);
}
function markSharedSeen(ctx, store, id, state) {
  const found = /* @__PURE__ */ new Map();
  addShared(found, state);
  for (const key of SHARED_KEYS) seen.set(keyOf(ctx, store, id, `shared.${key}`), found.get(`shared.${key}`) ?? GONE);
}
var indexFile = (store, id) => join5(store.studioDir, "authors", `${id}.json`);
function authorsOf(store, id, current, archive) {
  let index = { head: null, entries: {} };
  try {
    const raw = JSON.parse(readText(indexFile(store, id)) ?? "null");
    if (raw?.entries) index = raw;
  } catch {
  }
  if (!current) return { head: null, entries: {} };
  if (index.head === archive.head) return index;
  const last2 = archive.history(20).find((save) => !save.event);
  const unknown = { session: null, turn: last2?.turn ?? void 0, at: last2 ? Date.parse(last2.date) + 999 : 0 };
  const found = /* @__PURE__ */ new Map();
  const view = boardsOf(current);
  for (const board of boardIds(current.doc)) addBoard(found, view, board);
  addShared(found, current);
  for (const [resource, hash] of found) if (index.entries[resource]?.hash !== hash) index.entries[resource] = { ...unknown, hash };
  for (const [resource, entry] of Object.entries(index.entries)) if (!found.has(resource) && entry.hash !== GONE) index.entries[resource] = { ...unknown, hash: GONE };
  return index;
}
function untouched(before, after, id) {
  const node = before.nodes[id];
  return !!node && after.nodes[id] === node && node.children.every((child) => untouched(before, after, child));
}
function difference(current, next) {
  const before = /* @__PURE__ */ new Map();
  const after = /* @__PURE__ */ new Map();
  const old = current && boardsOf(current);
  const now = boardsOf(next);
  const boards = [];
  for (const id of /* @__PURE__ */ new Set([...current ? boardIds(current.doc) : [], ...boardIds(next.doc)])) {
    if (old && untouched(old.doc, now.doc, id) && JSON.stringify([old.meta[id], old.own?.[id]]) === JSON.stringify([now.meta[id], now.own?.[id]])) continue;
    boards.push(id);
    if (old) addBoard(before, old, id);
    addBoard(after, now, id);
  }
  if (current) addShared(before, current);
  addShared(after, next);
  for (const [resource, hash] of before) {
    if (after.get(resource) !== hash) continue;
    before.delete(resource);
    after.delete(resource);
  }
  return { before, after, boards };
}
var who = (author) => author.session === null ? "someone else" : `${author.sub ? "a subagent" : "another agent"} (session ${author.session.slice(0, 8) || "unknown"}${author.what ? `, \u201C${author.what}\u201D` : ""})`;
function guardedUpdate(ctx, store, id, change) {
  return store.update(id, (current, archive) => {
    const made = change(current, archive);
    const index = authorsOf(store, id, current, archive);
    const { before, after, boards } = difference(current, made.state);
    const touched = /* @__PURE__ */ new Set([...before.keys(), ...[...after.keys()].filter((resource) => index.entries[resource]?.hash === GONE)]);
    const me = ctx?.sessionManager?.getSessionId?.() ?? "";
    const { turn, since } = currentTurn(ctx?.sessionManager);
    const recent = (author) => !turn || author.turn === turn || since !== void 0 && author.at >= since;
    const pass = process.env.OMP_DESIGN_CLAIM?.trim();
    const claims = store.claims(id);
    const delegated = /* @__PURE__ */ new Set();
    const nameOf = (board) => displayName(current?.doc.nodes[board] ?? made.state.doc.nodes[board]);
    for (const board of boards) {
      const claim = claims.find((c2) => c2.boardId === board);
      if (!claim || ![...before.keys(), ...after.keys()].some((r2) => r2 === board || r2.startsWith(`${board}#`))) continue;
      if (claim.token !== pass) throw new StoreError(`Another agent is working on the board "${nameOf(board)}" right now. Work on other boards and come back to it later.`);
      delegated.add(board);
    }
    const others = [...touched].flatMap((resource) => {
      const author = index.entries[resource];
      const [board, part] = resource.split("#");
      return !author || author.session === me || delegated.has(board) ? [] : [{ resource, board, part, author, hash: before.get(resource) ?? GONE }];
    });
    const lost = others.filter((o) => o.part && turn && recent(o.author) && !after.has(o.resource) && made.state.doc.nodes[o.board]);
    if (lost.length) {
      throw new StoreError(`Rewriting "${nameOf(lost[0].board)}" would wipe the parts ${lost.map((o) => o.part).join(", ")}, which other agents completed during this request. Change single parts with write_part, or keep those parts filled between their markers.`);
    }
    for (const { resource, board, part, author, hash } of others) {
      const known = seen.get(keyOf(ctx, store, id, resource));
      if (known === hash || known === void 0 && !recent(author)) continue;
      const stale = known !== void 0;
      const during = `during this request by ${who(author)}`;
      if (resource.startsWith("shared.")) {
        throw new StoreError(`The shared styles were changed ${stale ? "after you last looked at them" : during}. Read them with get_basic_info, then repeat the change on the new ones.`);
      }
      if (part) {
        const problem2 = stale ? `changed after you last looked at it` : `was already written ${during}`;
        throw new StoreError(`Part "${part}" of "${nameOf(board)}" ${problem2}. Look at the board (get_screenshot or get_tree_summary), then write the part again if it still needs it.`);
      }
      const problem = stale ? `Another chat changed the board "${nameOf(board)}" after you last looked at it.` : `The board "${nameOf(board)}" was written ${during} and you have not looked at it.`;
      throw new StoreError(`${problem} Look at it (get_screenshot or get_tree_summary), then repeat the change on the new content.`);
    }
    return {
      ...made,
      committed: (head) => {
        const written = { session: me, turn, at: Date.now(), what: made.origin.summary, sub: ctx?.agent?.kind === "sub" || void 0 };
        for (const resource of /* @__PURE__ */ new Set([...before.keys(), ...after.keys()])) {
          const hash = after.get(resource) ?? GONE;
          index.entries[resource] = { ...written, hash };
          seen.set(keyOf(ctx, store, id, resource), hash);
        }
        index.head = head;
        try {
          mkdirSync5(join5(store.studioDir, "authors"), { recursive: true });
          writeAtomic(indexFile(store, id), JSON.stringify(index));
        } catch {
        }
      }
    };
  });
}

// extensions/studio-design.ts
function header(fileId, doc) {
  return { type: "text", text: JSON.stringify({ file: { id: fileId, name: doc.name }, contentHash: { tokens: tokensContentHash(doc.tokens) } }, null, 2) };
}
function dataResult(fileId, doc, data, details) {
  return { content: [header(fileId, doc), { type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }], ...details ? { details } : {} };
}
function errorResult(message, file) {
  return { content: [...file ? [header(file.id, file.doc)] : [], { type: "text", text: message }], isError: true };
}
function cwdOf(ctx) {
  return ctx?.sessionManager?.getCwd?.() ?? process.cwd();
}
var RECENT_SAVES = 500;
var isSub = (ctx) => ctx?.agent?.kind === "sub";
function originOf(ctx, toolCallId, tool, summary) {
  return { summary, tool, toolCallId, sessionId: ctx?.sessionManager?.getSessionId?.(), sub: isSub(ctx), ...currentTurn(ctx?.sessionManager) };
}
function titleOf(ctx, archive, raw) {
  const title = String(raw ?? "").trim().slice(0, 80);
  if (!title) return {};
  const inTurn = () => {
    const { turn } = currentTurn(ctx?.sessionManager);
    return turn ? archive.history(RECENT_SAVES).filter((save) => save.turn === turn) : [];
  };
  if (isSub(ctx)) return inTurn().some((save) => save.title && !save.sub) ? {} : { title };
  return {
    title,
    retitle: () => {
      const saves = inTurn();
      return saves.length > 0 && saves.find((save) => save.title)?.title !== title;
    }
  };
}
function onlyDesign(store) {
  const all = store.list();
  if (all.length === 1) return all[0];
  throw new StoreError(all.length ? `Pass fileId: this project has ${all.length} designs (${all.join(", ")}).` : "No design in this project yet. Call create_file first.");
}
function openFile(ctx, fileId) {
  const store = openStore(cwdOf(ctx));
  const id = fileId ?? onlyDesign(store);
  if (!store.exists(id)) throw new StoreError(`File not found: "${id}". Designs here: ${store.list().join(", ") || "none"}.`);
  const state = store.state(id);
  return { id, doc: state.doc, state, store };
}
function attempt(run) {
  try {
    return run();
  } catch (error) {
    if (error instanceof StoreError) return errorResult(error.message);
    throw error;
  }
}
var isResult = (value) => "content" in value;
function plainText(html) {
  return html.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
var guided = /* @__PURE__ */ new Set();
function guideText(ctx) {
  const { root, mainRoot } = projectRoots(cwdOf(ctx));
  guided.add(ctx?.sessionManager?.getSessionId?.() ?? "");
  noteDesignWork();
  return buildGuide(root, mainRoot);
}
function withGuide(ctx, result) {
  if (result.isError || guided.has(ctx?.sessionManager?.getSessionId?.() ?? "")) return result;
  return { ...result, content: [...result.content, { type: "text", text: `You had not read the design guide yet. Compare what you just wrote with it and fix what differs before presenting it.

${guideText(ctx)}` }] };
}
var ALL_SAVES = 1e5;
var savesOf = ({ id, store }) => ({ history: (limit) => store.history(id, limit) });
function versionsOf(saves) {
  return roundsOf(saves.history(ALL_SAVES));
}
function resolveVersion(saves, version) {
  const number = /^v?(\d{1,4})$/i.exec(version.trim())?.[1];
  if (!number) return version.trim();
  const round2 = versionsOf(saves).find((r2) => r2.number === Number(number));
  if (!round2) throw new StoreError(`There is no version V${number} of this design.`);
  return round2.hash;
}
function valuesFrom(options, pairs) {
  const values = {};
  for (const pair of pairs) {
    const cut = pair.indexOf("=");
    const id = (cut < 0 ? pair : pair.slice(0, cut)).trim();
    const raw = cut < 0 ? "true" : pair.slice(cut + 1).trim();
    const option = options.find((o) => o.id === id);
    if (!option) throw new Error(`This board has no option "${id}". Options: ${options.map((o) => o.id).join(", ") || "none"}.`);
    values[id] = option.type === "toggle" ? raw === "true" : raw;
    if (acceptedValues(options, values)[id] !== values[id]) throw new Error(`Option "${id}" does not accept "${raw}".`);
  }
  return acceptedValues(options, values);
}
function describeSpec(spec, rounds) {
  const round2 = rounds.find((r2) => r2.saves.includes(spec.rev));
  return {
    version: round2 ? `V${round2.number}` : spec.rev,
    frozenRev: spec.rev,
    confirmedByUser: spec.confirmed,
    rows: spec.rows.map((row) => ({ ...row, ...row.excluded ? { status: "excluded by the user" } : {} })),
    stillOpen: openRows(spec).map((row) => row.id)
  };
}
var INLINE_HTML_BYTES = 4096;
var FILE_ID_OPTIONAL = "The file to operate on. Defaults to the only design in this project.";
var NAME_TAKEN = /* @__PURE__ */ Symbol("name taken");
function updateNamed(ctx, store, name, change) {
  const base = designSlug(name);
  const { turn } = currentTurn(ctx?.sessionManager);
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    try {
      const saved = guardedUpdate(ctx, store, id, (current, archive) => {
        if (current && !(turn && current.doc.name === name && archive.history(ALL_SAVES).at(-1)?.turn === turn)) throw NAME_TAKEN;
        return change(id, current, archive);
      });
      return { id, ...saved };
    } catch (error) {
      if (error !== NAME_TAKEN) throw error;
    }
  }
}
function studioDesignExtension(pi) {
  const z = pi.zod;
  pi.on?.("before_agent_start", (_event, ctx) => {
    if (ctx?.agent?.kind !== "sub") rememberMainSession(ctx?.sessionManager);
  });
  pi.on?.("message_start", (event, ctx) => {
    const id = ctx?.sessionManager?.getSessionId?.();
    if (id && ctx?.agent?.kind !== "sub" && event.message?.role === "assistant") followWorking(id, () => currentTurn(ctx?.sessionManager).turn);
  });
  pi.on?.("agent_end", (event, ctx) => {
    const id = ctx?.sessionManager?.getSessionId?.();
    if (id && ctx?.agent?.kind !== "sub" && event.willContinue !== true) endWorking(id);
  });
  for (const name of ["session_switch", "session_shutdown"]) {
    pi.on?.(name, (_event, ctx) => {
      if (ctx?.agent?.kind !== "sub") endWorking();
    });
  }
  globalThis[/* @__PURE__ */ Symbol.for("omp-studio.question-open")] = () => endWorking();
  pi.on?.("tool_call", (event, ctx) => boardInBrowser(event, () => openStore(cwdOf(ctx)).studioDir));
  registerBoardTools(pi);
  registerTrialTool(pi);
  registerGuideTools(pi);
  registerSpecTools(pi);
  pi.registerTool({
    name: "create_file",
    label: "Studio Design",
    description: "Create an empty design file and return its id and name. Usually you want publish_boards, which creates the design and its boards in one call.",
    parameters: z.object({ name: z.string().optional().describe("Optional display name for the new file.") }),
    approval: "write",
    async execute(toolCallId, params, _signal, _onUpdate, ctx) {
      let store;
      try {
        store = openStore(cwdOf(ctx));
      } catch (error) {
        if (error instanceof StoreError) return errorResult(error.message);
        throw error;
      }
      const given = String(params?.name ?? "").trim().slice(0, 120);
      const name = given || "Untitled";
      const create = (current) => ({
        state: current ?? { doc: newDesign(name), studio: /* @__PURE__ */ new Map() },
        origin: originOf(ctx, toolCallId, "create_file", `Created \u201C${name}\u201D`),
        result: null
      });
      let fileId = "untitled";
      let doc;
      if (given) {
        const made = updateNamed(ctx, store, name, (_id, current) => create(current));
        fileId = made.id;
        doc = made.state.doc;
      } else {
        for (let n = 2; store.exists(fileId); n++) fileId = `untitled-${n}`;
        doc = guardedUpdate(ctx, store, fileId, create).state.doc;
      }
      return withGuide(ctx, { content: [{ type: "text", text: JSON.stringify({ fileId, name: doc.name, storage: store.mode }, null, 2) }] });
    }
  });
  pi.registerTool({
    name: "get_basic_info",
    label: "Studio Design",
    description: `Essential context about a design: file name, page name, node count, the page's artboards with sizes and canvas positions, the page list, font families in use and a compact list of design tokens. Call this first.
- Without pageId, the first page.
- worldX/worldY are canvas coordinates. Sizes and positions of flex children are null until the artboard has been measured by get_screenshot.`,
    parameters: z.object({
      pageId: z.string().optional().describe("The page to operate on. Defaults to the first page."),
      fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
    }),
    approval: "read",
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const file = attempt(() => openFile(ctx, params?.fileId));
      if (isResult(file)) return file;
      const pageId = params?.pageId ?? firstPageId(file.doc);
      if (!pageId || !file.doc.pages[pageId]) {
        return errorResult(`Page not found: "${pageId}". Use get_basic_info to list the pages in the currently open file.`, file);
      }
      const layout = knownLayout(file.store, file.id, file.state, pageId);
      const info = basicInfo(readerOf(file.doc), { pageId, activePageId: firstPageId(file.doc), layout, url: `studio-design:${file.id}` });
      const boardDetails = parseBoards(file.state.studio.get(BOARDS_FILE));
      const boardParts = Object.fromEntries(
        pageFrames(file.doc, pageId).map((frame) => [frame.id, listParts(boardHtml(file.doc, frame.id))]).filter(([, parts]) => parts.length)
      );
      const sharedRaw = file.state.studio.get(SHARED_FILE);
      markSharedSeen(ctx, file.store, file.id, file.state);
      return withGuide(
        ctx,
        dataResult(file.id, file.doc, {
          ...info,
          ...Object.keys(boardDetails).length ? { boardDetails } : {},
          ...Object.keys(boardParts).length ? { boardParts } : {},
          ...sharedRaw ? { shared: parseShared(sharedRaw) } : {}
        })
      );
    }
  });
  pi.registerTool({
    name: "get_tree_summary",
    label: "Studio Design",
    description: `A compact, indented outline of a subtree.
- One line per node with its component type, name, id and size; sizes show "?" when they depend on layout not yet measured (get_screenshot measures the artboard).
- Use it to orient yourself before reading specific nodes.
- An interactive board is one node: its HTML (or one part of it) is written to a file, returned as htmlPath: edit that file and publish it back with htmlPath. With shared styles, renderedPath is the page as drawn (read only).
- Errors if the node does not exist.`,
    parameters: z.object({
      nodeId: z.string().describe("Id of the root node."),
      depth: z.number().optional().describe("How many levels to show (default 3, max 10). Deeper nodes appear as a child count."),
      part: z.string().optional().describe("Interactive board: the file holds only this part."),
      fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
    }),
    approval: "read",
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const file = attempt(() => openFile(ctx, params?.fileId));
      if (isResult(file)) return file;
      const node = file.doc.nodes[params.nodeId];
      if (!node) {
        return errorResult(
          `Node not found: "${params.nodeId}". The node may have been deleted, the ID is incorrect, or it exists in a different file. Use get_basic_info to list the artboards, or get_tree_summary on an artboard to explore the hierarchy.`,
          file
        );
      }
      const layout = knownLayout(file.store, file.id, file.state, pageIdOfNode(readerOf(file.doc), node.id) ?? void 0);
      const summary = treeSummary(readerOf(file.doc), node, params.depth, layout);
      const whole = node.component !== "PageRoot" && topLevelOf(file.doc, node.id).id === node.id;
      const part = String(params.part ?? "").trim();
      if (node.component !== "Embed") {
        if (part) return errorResult(`"${displayName(node)}" is not an interactive board: it has no parts.`, file);
        if (whole) markSeen(ctx, file.store, file.id, file.state, [node.id]);
        return dataResult(file.id, file.doc, summary);
      }
      const page = node.html ?? "";
      const html = part ? partContents(page).get(part) : page;
      if (html === void 0) return errorResult(`There is no part "${part}". Parts: ${listParts(page).map((p4) => p4.id).join(", ") || "none"}.`, file);
      const htmlPath = writeSource(file.store.renderDir(file.id), ctx?.sessionManager?.getSessionId?.() ?? "", part ? `${node.id}-${part}` : node.id, html);
      if (whole) {
        if (part) markPartSeen(ctx, file.store, file.id, file.state, node.id, part);
        else markSeen(ctx, file.store, file.id, file.state, [node.id]);
      }
      const bytes2 = Buffer.byteLength(html, "utf8");
      const parts = listParts(page);
      const warnings = partWarnings(page, part || void 0);
      const styles = sharedFor(parseShared(file.state.studio.get(SHARED_FILE)), node.id);
      const renderedPath = styles && writeSource(file.store.renderDir(file.id), ctx?.sessionManager?.getSessionId?.() ?? "", node.id, withShared(page, styles), true);
      return dataResult(file.id, file.doc, { ...summary, htmlPath, bytes: bytes2, ...renderedPath ? { renderedPath } : {}, ...parts.length ? { parts } : {}, ...warnings.length ? { warnings } : {}, ...bytes2 < INLINE_HTML_BYTES ? { html } : {} });
    }
  });
  pi.registerTool({
    name: "write_html",
    label: "Studio Design",
    description: `Turn HTML into design layers, inside a node or in its place: for small corrections to a board. To create boards or rewrite whole ones use publish_boards. Everything written for the same user request is one version. The user sees it after you check the render with get_screenshot.
Markup rules:
- Styles go in style="..." attributes. A <style> element is resolved into inline styles; its @keyframes are kept and the custom properties of its :root block become the design's tokens, so var(--name) stays a token.
- Prefer the project's design tokens wherever they exist.
- Lay out with flexbox (display: flex, padding, gap). Not supported: margin, display: inline, display: grid, <table>.
- Give layers names with the layer-name attribute, e.g. <div layer-name="Hero">.
- Icons should be SVG, never emoji.
- To add an artboard, write a <div> with width and height into the page root (rootNodeId from get_basic_info).
- For an interactive prototype (scripts, real controls), wrap the whole page in <x-embed style="width:\u2026;height:\u2026">\u2026</x-embed>: it runs in a sandbox as one layer.`,
    parameters: z.object({
      html: z.string().describe("HTML to turn into design nodes. Standard elements with inline CSS styles (a <style> element may define @keyframes and :root tokens)."),
      targetNodeId: z.string().describe('Target node. "insert-children" appends the new nodes inside it; "replace" removes it and puts the new nodes in its place.'),
      mode: z.enum(["insert-children", "replace"]).describe('"insert-children": add the new layers inside the target, after its existing children. "replace": put the new layers where the target was and remove the target; one replacement layer keeps the target id.'),
      title: z.string().optional().describe("Title of this version for the user, 2-6 words in their language. Pass it with the last write of the request."),
      fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
    }),
    approval: "write",
    async execute(toolCallId, params, _signal, _onUpdate, ctx) {
      const file = attempt(() => openFile(ctx, params?.fileId));
      if (isResult(file)) return file;
      const text2 = plainText(String(params.html ?? ""));
      const summary = text2 ? `Wrote \u201C${text2.slice(0, 48)}${text2.length > 48 ? "\u2026" : ""}\u201D` : "Wrote HTML";
      try {
        const saved = guardedUpdate(ctx, file.store, file.id, (current, archive) => {
          if (!current) throw new StoreError(`File not found: "${file.id}".`);
          const target = current.doc.nodes[params.targetNodeId];
          const board = target && target.component !== "PageRoot" ? topLevelOf(current.doc, target.id).id : null;
          const written = writeHtml(current.doc, { html: String(params.html ?? ""), targetNodeId: params.targetNodeId, mode: params.mode });
          return {
            state: { doc: written.doc, studio: current.studio },
            origin: {
              ...originOf(ctx, toolCallId, "write_html", summary),
              ...titleOf(ctx, archive, params.title)
            },
            result: { data: written.data }
          };
        });
        return withGuide(ctx, dataResult(file.id, saved.state.doc, saved.result.data, { version: saved.version }));
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : String(error), file);
      }
    }
  });
  pi.registerTool({
    name: "get_screenshot",
    label: "Studio Design",
    description: "Capture a node as an image, rendered by Studio in its sandboxed preview (no browser, no server). Studio captures the whole artboard that contains the node, shows it to the user and measures its layers (sizes then appear in get_basic_info and get_tree_summary). Check your work with it after meaningful changes: the user sees the design once you looked at it. With `options` or `html` it is a trial: nothing is saved and the design does not change.",
    parameters: z.object({
      nodeId: z.string().describe("Id of the node to capture."),
      scale: z.number().optional().describe("Accepted for compatibility with Paper; Studio captures at its own display scale."),
      options: z.array(z.string()).optional().describe(`Trial: values of the board's declared options, e.g. ["T1=true", "theme=light"].`),
      html: z.string().optional().describe("Trial: show the board with this HTML instead of its own, without saving it."),
      version: z.string().optional().describe('Version to look at, e.g. "V2". Defaults to the latest.'),
      fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
    }),
    approval: "read",
    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      const file = attempt(() => {
        const open = openFile(ctx, params?.fileId);
        if (!params.version) return open;
        const state = open.store.state(open.id, resolveVersion(savesOf(open), params.version));
        return { ...open, state, doc: state.doc };
      });
      if (isResult(file)) return file;
      const node = file.doc.nodes[params.nodeId];
      if (!node) {
        return errorResult(
          `Node not found: "${params.nodeId}". The node may have been deleted, the ID is incorrect, or it exists in a different file. Use get_basic_info or get_tree_summary to discover valid node IDs.`,
          file
        );
      }
      if (node.component === "PageRoot") {
        return errorResult("Cannot screenshot a page root node. Screenshot an artboard instead; use get_basic_info to list the artboards on the page.", file);
      }
      let shot;
      try {
        const board = topLevelOf(file.doc, node.id);
        let state = file.state;
        if (params.html !== void 0) {
          const size = pageFrames(file.doc, pageIdOfNode(readerOf(file.doc), board.id) ?? void 0).find((f3) => f3.id === board.id);
          state = { ...state, doc: putBoard(file.doc, { id: board.id, name: displayName(board), html: params.html, width: size.width, height: size.height, interactive: board.component === "Embed" }).doc };
        }
        const values = params.options?.length ? valuesFrom(parseBoards(state.studio.get(BOARDS_FILE))[board.id]?.options ?? [], params.options) : void 0;
        shot = await snapshotFrame(
          file.store,
          file.id,
          state,
          // Con un HTML di prova i livelli interni non esistono piu': si guarda la tavola.
          board.id,
          { title: `Studio Design \xB7 ${file.doc.name}`, sessionId: ctx?.sessionManager?.getSessionId?.() ?? "unknown", toolCallId },
          { signal, values, draft: params.html !== void 0 || params.version !== void 0 }
        );
      } catch (error) {
        return errorResult(`Failed to capture screenshot of node "${node.id}": ${error.message}`, file);
      }
      const { ack, frame } = shot;
      if (!ack?.snapshot?.data) {
        const reason = !ack ? "Studio did not answer in time (is it running?)" : ack.snapshotError ?? ack.errors?.map((e4) => e4.message).join("; ") ?? "no image";
        return errorResult(`Failed to capture screenshot of node "${node.id}": ${reason}`, file);
      }
      const content = [header(file.id, file.doc), { type: "image", data: ack.snapshot.data, mimeType: ack.snapshot.mimeType || "image/png" }];
      if (!params.version && params.html === void 0) markSeen(ctx, file.store, file.id, file.state, [frame.id]);
      if (frame.id !== node.id) content.push({ type: "text", text: `Note: Studio captured the whole artboard "${displayName(frame)}" (${frame.id}) that contains this node.` });
      return { content, details: { renderPath: shot.renderPath, width: ack.width, height: ack.height, measured: Boolean(ack.layout) } };
    }
  });
  pi.registerTool({
    name: "get_version_history",
    label: "Studio Design",
    description: "The design's versions as the user sees them (V1, V2\u2026: one per request, with title and approval), then the single saves, newest first, with the chat session and tool call that produced each one.",
    parameters: z.object({
      limit: z.number().optional().describe("Most commits to list (default 20)."),
      skip: z.number().optional().describe("Newest commits to skip, to page back through history."),
      fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
    }),
    approval: "read",
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const file = attempt(() => openFile(ctx, params?.fileId));
      if (isResult(file)) return file;
      const limit = Math.min(100, Math.max(1, Math.trunc(params?.limit ?? 20)));
      const commits = file.store.history(file.id, limit + 1, Math.max(0, Math.trunc(params?.skip ?? 0)));
      return dataResult(file.id, file.doc, {
        tracked: true,
        storage: file.store.mode,
        versions: versionsOf(savesOf(file)).map((r2) => ({ version: `V${r2.number}`, title: r2.title, date: r2.date, hash: r2.hash, ...r2.approved ? { approved: true } : {} })),
        commits: commits.slice(0, limit),
        moreCommits: commits.length > limit
      });
    }
  });
}
var MAX_CHECKS = 4;
function boardId(doc, key) {
  const frames = pageFrames(doc);
  const found = frames.find((f3) => f3.id === key) ?? frames.find((f3) => f3.name === key);
  if (!found) throw new StoreError(`Board not found: "${key}". Boards: ${frames.map((f3) => f3.name).join(", ") || "none"}.`);
  return found.id;
}
async function lookAt(ctx, store, fileId, state, ids, toolCallId, signal) {
  const details = parseBoards(state.studio.get(BOARDS_FILE));
  const images = [];
  const problems = [];
  for (const id of ids) {
    const label = displayName(state.doc.nodes[id]);
    const { ack } = await snapshotFrame(store, fileId, state, id, { title: `Studio Design \xB7 ${state.doc.name}`, sessionId: ctx?.sessionManager?.getSessionId?.() ?? "unknown", toolCallId }, { signal });
    if (!ack) {
      problems.push("Studio did not confirm the render in time: tell the user you have not seen the result.");
      break;
    }
    for (const error of ack.errors ?? []) problems.push(`${label}: ${error.message}`);
    if (ack.snapshotError) problems.push(`${label}: ${ack.snapshotError}`);
    const deaf = (details[id]?.options ?? []).filter((option) => ack.optionsWired && !ack.optionsWired.includes(option.id));
    if (deaf.length) problems.push(`${label}: nothing on the page uses the options ${deaf.map((option) => option.id).join(", ")}. Add data-option or studioOptions.onChange.`);
    if (!ack.snapshot?.data) continue;
    markSeen(ctx, store, fileId, state, [id]);
    images.push({ type: "text", text: `${label}:` }, { type: "image", data: ack.snapshot.data, mimeType: ack.snapshot.mimeType || "image/png" });
  }
  return { images, problems };
}
function registerBoardTools(pi) {
  const z = pi.zod;
  pi.registerTool({
    name: "publish_boards",
    label: "Studio Design",
    // Montato come comando bash, i suoi argomenti non arrivano in streaming e
    // la tavola non si puo' mostrare mentre l'agente la scrive (SD-031).
    // Le spiegazioni stanno nella guida: questa descrizione e' in ogni chat.
    loadMode: "essential",
    description: `First choice whenever the user wants to see an interface (mockup, prototype, preview, component, dialog, dashboard, flow, redesign, variants), also when they say "prototype" or "preview"; studio_preview is only the fallback.
Creates or updates boards in one call, as one version per user request, shows them to the user while you write them and returns images. Call get_design_guide first, once per session. New design: pass name; existing: fileId. A board with the same name or id is rewritten.
This is the visual conversation with the user, not a report at the end: publish rough boards at once, before any app code, and refine what they choose. To click, type or measure in a board use try_board, never a browser.`,
    parameters: z.object({
      title: z.string().optional().describe("What changed, 2-6 words in the user's language. Required unless you are a subagent."),
      name: z.string().optional().describe("Name of a new design."),
      fileId: z.string().optional().describe("Design to update. Defaults to the only one."),
      shared: z.object({ css: z.string().optional(), js: z.string().optional() }).optional().describe("Styles and script for every interactive board of the design, stored once."),
      boards: z.array(
        z.object({
          // Nome e misure prima dell'HTML: la superficie da' alla tavola il suo
          // posto mentre il resto e' ancora in arrivo (SD-031).
          name: z.string().describe("Stable across versions."),
          id: z.string().optional().describe("Board to rewrite, when the name changes."),
          width: z.number().describe("px"),
          height: z.number().describe("px, no inner scrolling."),
          html: z.string().optional().describe("Page HTML with its <style>. Default for new boards: the user watches it arrive."),
          htmlPath: z.string().optional().describe("File to read instead of html, only to touch up a board already published."),
          interactive: z.boolean().optional().describe("Page with scripts and real controls. Otherwise HTML/CSS layers (flexbox)."),
          shared: z.boolean().optional().describe("false: without the shared styles."),
          note: z.string().optional().describe("Why this board or variant exists."),
          group: z.string().optional().describe("Same group: shown side by side."),
          options: z.array(
            z.object({
              id: z.string().describe("Stable, e.g. T1."),
              label: z.string(),
              type: z.enum(["toggle", "choice"]),
              value: z.string().optional().describe('Suggested: "true"/"false" or a choice.'),
              choices: z.array(z.object({ value: z.string(), label: z.string() })).optional()
            })
          ).optional().describe("Switches of an interactive board.")
        })
      ).optional(),
      restore: z.array(z.object({ version: z.string().describe('e.g. "V2"'), board: z.string() })).optional().describe("Boards to bring back from an older version."),
      remove: z.array(z.string()).optional().describe("Boards to remove."),
      dropped: z.string().optional().describe("Controls or states of the real screen the design leaves out, and why."),
      check: z.boolean().optional().describe("Return images (default true).")
    }),
    approval: "write",
    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      const title = String(params?.title ?? "").trim();
      if (!title && !isSub(ctx)) return errorResult("title is required: tell the user in a few words what changed.");
      const boards = params.boards ?? [];
      const restore = params.restore ?? [];
      const remove = params.remove ?? [];
      const titleOnly = !boards.length && !restore.length && !remove.length && !params.shared;
      const nothing = "Nothing to publish: pass boards, restore, remove or shared. A title alone names the version this request already saved.";
      if (titleOnly && (!title || params.name && !params.fileId)) return errorResult(nothing);
      let file = null;
      let store;
      const name = String(params.name ?? "").trim().slice(0, 120);
      const creating = !!name && !params.fileId;
      let pages;
      try {
        store = openStore(cwdOf(ctx));
        if (!creating) file = openFile(ctx, params.fileId);
        pages = boards.map((board) => htmlFrom(cwdOf(ctx), ctx?.sessionManager, join6(store.studioDir, "render"), board, `Board "${board?.name}"`));
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : String(error), file ?? void 0);
      }
      const change = (fileId, current, archive) => {
        if (file && !current) throw new StoreError(`File not found: "${fileId}".`);
        let doc = current?.doc ?? newDesign(name);
        const meta = { ...parseBoards(current?.studio.get(BOARDS_FILE)) };
        const shared = parseShared(current?.studio.get(SHARED_FILE));
        const own = { ...shared.boards };
        const written = [];
        const warnings = [];
        const removed = remove.map((key) => boardId(doc, key));
        if (removed.length) doc = removeBoards(doc, removed);
        for (const id of removed) delete own[id];
        if (params.shared) {
          for (const key of ["css", "js"]) if (params.shared[key] !== void 0) shared[key] = params.shared[key] || void 0;
        }
        for (const item of restore) {
          const old = archive.state(resolveVersion(archive, item.version));
          const oldId = boardId(old.doc, item.board);
          const back = restoreBoard(doc, old.doc, oldId);
          doc = back.doc;
          const details = parseBoards(old.studio.get(BOARDS_FILE))[oldId];
          if (details) meta[back.id] = details;
          else delete meta[back.id];
          const then = parseShared(old.studio.get(SHARED_FILE));
          const styles2 = sharedFor(then, oldId);
          const now = sharedFor({ css: shared.css, js: shared.js }, back.id);
          if (then.boards?.[oldId] !== null && styles2?.css === now?.css && styles2?.js === now?.js) delete own[back.id];
          else own[back.id] = styles2 ?? null;
          written.push(back.id);
        }
        for (const [index, board] of boards.entries()) {
          const label = String(board?.name ?? "").trim().slice(0, 120);
          if (!label) throw new Error("Every board needs a name.");
          const html = pages[index];
          const width = Math.round(Number(board.width));
          const height = Math.round(Number(board.height));
          if (!(width >= 16 && width <= 8e3 && height >= 16 && height <= 2e4)) throw new Error(`Board "${label}" needs width and height in px.`);
          const options = cleanOptions(Array.isArray(board.options) ? board.options.map((o) => o?.type === "toggle" ? { ...o, value: o.value === true || o.value === "true" } : o) : board.options);
          if (options.length && !board.interactive) throw new Error(`Board "${label}" declares options but is still: pass interactive: true.`);
          const broken = board.interactive ? partProblems(html) : [];
          if (broken.length) throw new Error(`Board "${label}": ${broken.join("; ")}.`);
          const put = putBoard(doc, { name: label, html, width, height, interactive: board.interactive === true, id: board.id });
          doc = put.doc;
          meta[put.id] = { ...board.note?.trim() ? { note: board.note.trim() } : {}, ...board.group?.trim() ? { group: board.group.trim() } : {}, ...options.length ? { options } : {} };
          if (board.shared === false) own[put.id] = null;
          else delete own[put.id];
          written.push(put.id);
          warnings.push(...put.warnings.map((warning) => `${label}: ${warning}`));
        }
        const studio = new Map(current?.studio ?? []);
        const text2 = boardsText(meta, (id) => !!doc.nodes[id]);
        if (text2) studio.set(BOARDS_FILE, text2);
        else studio.delete(BOARDS_FILE);
        shared.boards = own;
        const styles = sharedText(shared);
        if (styles) studio.set(SHARED_FILE, styles);
        else studio.delete(SHARED_FILE);
        const summary = titleOnly ? `Titled \u201C${title}\u201D` : `Published ${written.map((id) => `\u201C${displayName(doc.nodes[id])}\u201D`).slice(0, 3).join(", ") || title || "boards"}`;
        return {
          state: { doc, studio },
          origin: { ...originOf(ctx, toolCallId, "publish_boards", summary), ...titleOf(ctx, archive, title), dropped: params.dropped?.trim() || void 0 },
          result: { written, warnings }
        };
      };
      try {
        const saved = creating ? updateNamed(ctx, store, name, change) : { id: file.id, ...guardedUpdate(ctx, store, file.id, (current, archive) => change(file.id, current, archive)) };
        const fileId = saved.id;
        if (titleOnly && !saved.version) return errorResult(nothing, file ?? void 0);
        const { written, warnings } = saved.result;
        markSeen(ctx, store, fileId, saved.state, written);
        if (params.shared) markSharedSeen(ctx, store, fileId, saved.state);
        const data = parseShared(saved.state.studio.get(SHARED_FILE));
        const affected = written.length || !params.shared ? written : pageFrames(saved.state.doc).filter((f3) => f3.component === "Embed" && sharedFor(data, f3.id)).map((f3) => f3.id);
        const looked = params.check === false ? [] : affected.slice(0, MAX_CHECKS);
        const { images, problems } = await lookAt(ctx, store, fileId, saved.state, looked, toolCallId, signal);
        for (const id of titleOnly ? pageFrames(saved.state.doc).map((f3) => f3.id) : written) {
          warnings.push(...partWarnings(boardHtml(saved.state.doc, id)).map((warning) => `${displayName(saved.state.doc.nodes[id])}: ${warning}`));
        }
        const round2 = versionsOf(savesOf({ id: fileId, store })).find((r2) => r2.saves.includes(saved.version ?? ""));
        const variants = !isSub(ctx) && hasVariants(boards.map((board) => board.group));
        const output = {
          fileId,
          version: round2 ? `V${round2.number}` : "unchanged",
          // Con il solo titolo non ci sono tavole da elencare: si dice cosa e' successo.
          ...titleOnly ? { titled: round2?.title === title.slice(0, 80) ? `Saved the title \u201C${round2.title}\u201D for this version.` : `Title not saved: the version is already titled \u201C${round2?.title ?? ""}\u201D by the main agent.` } : {},
          boards: written.map((id) => {
            const parts = listParts(boardHtml(saved.state.doc, id));
            return { id, name: displayName(saved.state.doc.nodes[id]), ...parts.length ? { parts } : {} };
          }),
          ...warnings.length ? { warnings } : {},
          ...problems.length ? { problems } : {},
          ...affected.length > looked.length && params.check !== false ? { notChecked: affected.slice(looked.length).map((id) => displayName(saved.state.doc.nodes[id])) } : {},
          ...variants ? { next: "These are variants: fix only what is broken, then stop and ask the user which one they prefer. No refinements, no app code before their answer." } : {}
        };
        const result = dataResult(fileId, saved.state.doc, output, { version: saved.version });
        return withGuide(ctx, { ...result, content: [...result.content, ...images], ...problems.length ? { isError: images.length === 0 } : {} });
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : String(error), file ?? void 0);
      }
    }
  });
  pi.registerTool({
    name: "write_part",
    label: "Studio Design",
    description: "Replace the content of one part (between <!--part:ID--> and <!--/part:ID-->) of an interactive board, leaving the rest as it is now: several agents can fill different parts of one board at the same time.",
    parameters: z.object({
      board: z.string().describe("Board name or id."),
      part: z.string().describe("Part id."),
      html: z.string().optional().describe("Content of the part, without its markers; its <style> and <script> stay with it."),
      htmlPath: z.string().optional().describe("File to read instead of html."),
      title: z.string().optional().describe("Version title; a subagent leaves it to the main agent."),
      check: z.boolean().optional().describe("Return an image of the board (default false)."),
      fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
    }),
    approval: "write",
    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      const part = String(params.part ?? "").trim();
      try {
        const store = openStore(cwdOf(ctx));
        const fileId = params.fileId ?? onlyDesign(store);
        const content = htmlFrom(cwdOf(ctx), ctx?.sessionManager, join6(store.studioDir, "render"), params, `Part "${part}"`);
        if (hasPartMarkers(content)) return errorResult("Pass only the content of the part, without part markers.");
        const saved = guardedUpdate(ctx, store, fileId, (current, archive) => {
          if (!current) throw new StoreError(`File not found: "${fileId}".`);
          const id2 = boardId(current.doc, params.board);
          const name2 = displayName(current.doc.nodes[id2]);
          const html = boardHtml(current.doc, id2);
          const parts = listParts(html);
          if (!parts.some((p4) => p4.id === part)) {
            const known = parts.map((p4) => `${p4.id} (${p4.done ? "done" : "pending"})`).join(", ");
            throw new StoreError(known ? `"${name2}" has no part "${part}". Parts: ${known}.` : `"${name2}" has no parts: publish it interactive with <!--part:ID--><!--/part:ID--> markers.`);
          }
          const next = replacePart(html, part, content);
          if (partProblems(next).length || listParts(next).map((p4) => p4.id).join() !== parts.map((p4) => p4.id).join()) {
            throw new Error(`Part "${part}" leaves a comment, <script>, <style> or <textarea> open: close it.`);
          }
          const tx = new Transaction(current.doc);
          tx.updateNode(id2, (node) => {
            node.html = next;
          });
          return {
            state: { doc: tx.commit().doc, studio: current.studio },
            origin: { ...originOf(ctx, toolCallId, "write_part", `Wrote part ${part} of \u201C${name2}\u201D`), ...titleOf(ctx, archive, params.title) },
            result: { id: id2, name: name2 }
          };
        });
        const { id, name } = saved.result;
        const { images, problems } = await lookAt(ctx, store, fileId, saved.state, params.check === true ? [id] : [], toolCallId, signal);
        const pending = listParts(boardHtml(saved.state.doc, id)).filter((p4) => !p4.done).map((p4) => p4.id);
        const warnings = partWarnings(boardHtml(saved.state.doc, id), part);
        const result = dataResult(fileId, saved.state.doc, { board: { id, name }, part, pending, ...warnings.length ? { warnings } : {}, ...problems.length ? { problems } : {} }, { version: saved.version });
        return withGuide(ctx, { ...result, content: [...result.content, ...images] });
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : String(error));
      }
    }
  });
}
function hasVariants(groups) {
  const named2 = groups.map((group) => group?.trim()).filter(Boolean);
  return new Set(named2).size < named2.length;
}
function registerTrialTool(pi) {
  const z = pi.zod;
  pi.registerTool({
    name: "try_board",
    label: "Studio Design",
    description: `Use an interactive board like a user and see what happens: click, type, press keys, hover, scroll, drag, measure, take images. It runs in Studio, on the published board, without a browser and without taking the user's keyboard. Every trial starts from a fresh page and changes nothing in the design.
Steps run in order and stop at the first that fails; each waits for the page and its animations to be still. Example: {"board":"A","steps":[{"do":"fill","target":".search input","text":"gpt 6"},{"do":"shot","at":90},{"do":"press","key":"ArrowDown"},{"do":"read","target":"[role=option][aria-selected=true]"},{"do":"eval","code":"document.querySelectorAll('.row').length"}]}`,
    parameters: z.object({
      board: z.string().describe("Board name or id."),
      steps: z.array(
        z.object({
          do: z.enum(TRIAL_ACTIONS).describe("fill replaces the text at once, type writes it key by key, select picks in a native select, read returns text, box and state."),
          target: z.string().optional().describe('CSS selector or "text=Visible text"; the first visible match. In shot it crops the image to that element; in wait it is what must appear.'),
          to: z.string().optional().describe("drag: where to drop, same syntax."),
          text: z.string().optional().describe("fill, type, select."),
          key: z.string().optional().describe('press: "Enter", "ArrowDown", "Shift+Tab", "Meta+K".'),
          by: z.number().optional().describe("scroll: px down, negative up."),
          ms: z.number().optional().describe("wait: duration, or the limit for target."),
          at: z.number().optional().describe("shot, read, eval: freeze the animations started by the previous step at this many ms, instead of waiting for them to end."),
          code: z.string().optional().describe("eval: JavaScript run in the page, an expression or a body with return; await works.")
        })
      ).describe("At most 40 steps, 6 shots and 20 seconds. A final image always comes back."),
      options: z.array(z.string()).optional().describe(`Values of the board's declared options to start with, e.g. ["theme=dark"].`),
      version: z.string().optional().describe('Version to try, e.g. "V2". Defaults to the latest.'),
      fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
    }),
    approval: "read",
    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      const file = attempt(() => {
        const open = openFile(ctx, params?.fileId);
        if (!params.version) return open;
        const state = open.store.state(open.id, resolveVersion(savesOf(open), params.version));
        return { ...open, state, doc: state.doc };
      });
      if (isResult(file)) return file;
      try {
        const id = boardId(file.doc, String(params.board ?? ""));
        if (file.doc.nodes[id].component !== "Embed") throw new Error("This board is still: there is nothing to operate. Look at it with get_screenshot, or publish it with interactive: true.");
        const steps = cleanSteps(params.steps);
        const values = params.options?.length ? valuesFrom(parseBoards(file.state.studio.get(BOARDS_FILE))[id]?.options ?? [], params.options) : void 0;
        const { ack } = await snapshotFrame(file.store, file.id, file.state, id, { title: `Studio Design \xB7 ${file.doc.name}`, sessionId: ctx?.sessionManager?.getSessionId?.() ?? "unknown", toolCallId }, { signal, values, steps });
        if (!ack) throw new Error("Studio did not answer in time (is it running?). The trial has no result.");
        const trial = ack.trial;
        if (!trial || trial.error) throw new Error(`The trial did not run: ${trial?.error ?? ack.errors?.map((e4) => e4.message).join("; ") ?? "this Studio is older than the tool"}.`);
        if (!params.version) markSeen(ctx, file.store, file.id, file.state, [id]);
        const lines = steps.map((step, index) => {
          const done = trial.steps[index];
          const name = `${index + 1}. ${step.do}`;
          return done ? `${name}: ${done.ok ? "" : "FAILED, "}${done.detail}` : `${name}: not run`;
        });
        const failed = trial.steps.some((step) => !step.ok);
        const errors = (ack.errors ?? []).map((e4) => e4.message);
        const content = [header(file.id, file.doc), { type: "text", text: [...lines, ...errors.length ? [`Page errors: ${errors.join("; ")}`] : []].join("\n") }];
        for (const [index, shot] of trial.shots.entries()) content.push({ type: "text", text: `Image ${index + 1}, step ${shot.step + 1}:` }, { type: "image", data: shot.data, mimeType: shot.mimeType });
        const last2 = steps.at(-1);
        const repeated = !failed && last2.do === "shot" && last2.at === void 0 && !last2.target;
        if (ack.snapshot?.data && !repeated) content.push({ type: "text", text: failed ? "Where it stopped:" : "At the end:" }, { type: "image", data: ack.snapshot.data, mimeType: ack.snapshot.mimeType || "image/png" });
        return { content, ...failed ? { isError: true } : {} };
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : String(error), file);
      }
    }
  });
}
function registerGuideTools(pi) {
  const z = pi.zod;
  pi.registerTool({
    name: "get_design_guide",
    label: "Studio Design",
    description: "The design rules for this project: the user's preferences, DESIGN.md and PRODUCT.md, the real style of the code or a starting point when there is none, and how boards, variants and options work. Read it before the first design or preview of the session.",
    parameters: z.object({}),
    approval: "read",
    async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
      return { content: [{ type: "text", text: guideText(ctx) }] };
    }
  });
  pi.registerTool({
    name: "design_rules",
    label: "Studio Design",
    description: `Save lasting design rules in .omp/design-rules.md: "preference" is a taste the user confirmed; "translation" says how prototype elements and tokens become this app's components, styles and states. Ids stay stable; the user can edit the file.`,
    parameters: z.object({
      add: z.array(z.object({ section: z.enum(["preference", "translation"]), text: z.string().describe("One rule, one line.") })).optional(),
      remove: z.array(z.string()).optional().describe("Ids to remove, e.g. P-02.")
    }),
    approval: "write",
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const { root, mainRoot } = projectRoots(cwdOf(ctx));
      const path = rulesPath(root, mainRoot);
      return { content: [{ type: "text", text: `${path}

${editRules(path, params?.add ?? [], params?.remove ?? [])}` }] };
    }
  });
}
function registerSpecTools(pi) {
  const z = pi.zod;
  const read = (ctx, fileId) => attempt(() => openFile(ctx, fileId));
  pi.registerTool({
    name: "write_spec",
    label: "Studio Design",
    description: "Freeze the chosen version with one checkable row per element, state, size, shortcut, text, token or behavior. When the user explicitly approves or asks to implement it in chat, pass version and chatApproval: this approves the design and confirms the spec together, no extra click. Otherwise leave it for review. Replaces rows; unchanged rows keep id and status.",
    parameters: z.object({
      rows: z.array(z.object({ kind: z.enum(SPEC_KINDS), text: z.string(), board: z.string().optional().describe("Board name where it is visible.") })),
      version: z.string().optional().describe('Approved version, e.g. "V5". Defaults to the latest.'),
      chatApproval: z.string().optional().describe("Exact quote from the current user message explicitly approving this version or directing implementation. Never infer from praise, quoted examples, proposed changes or ambiguous references."),
      fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
    }),
    approval: "write",
    async execute(toolCallId, params, _signal, _onUpdate, ctx) {
      const file = read(ctx, params?.fileId);
      if (isResult(file)) return file;
      try {
        const rounds = versionsOf(savesOf(file));
        const confirmed = params.chatApproval !== void 0;
        if (confirmed) {
          const quote = params.chatApproval?.trim().replace(/\s+/g, " ");
          const request = currentTurn(ctx?.sessionManager, Infinity);
          if (isSub(ctx) || !quote || !request.prompt?.includes(quote)) {
            return errorResult("Chat approval requires the main agent and a direct quote from the current user request.", file);
          }
          if (!params.version) return errorResult("Specify the exact version the user approved in chat.", file);
        }
        const rev = params.version ? resolveVersion(savesOf(file), params.version) : (rounds.find((r2) => r2.approved) ?? rounds[0])?.hash;
        if (!rev) return errorResult("This design has no version yet.", file);
        const { root, mainRoot } = projectRoots(cwdOf(ctx));
        const rules = readRules(rulesPath(root, mainRoot));
        const saved = guardedUpdate(ctx, file.store, file.id, (current, archive) => {
          if (!current) throw new StoreError(`File not found: "${file.id}".`);
          if (confirmed && !versionsOf(archive).some((round2) => round2.hash === rev)) {
            throw new StoreError("The approved revision is not a current version of this design. Check get_version_history.");
          }
          const old = parseSpec(current.studio.get(SPEC_FILE));
          const spec = { rev, confirmed, rows: mergeRows(old?.rows ?? [], params.rows ?? []) };
          if (!spec.rows.length) throw new Error("The spec needs at least one row.");
          const studio = new Map(current.studio);
          studio.set(SPEC_FILE, specText(spec));
          if (rules) studio.set("studio/rules.json", `${JSON.stringify({ text: rules }, null, 2)}
`);
          return { state: { doc: current.doc, studio }, origin: { ...originOf(ctx, toolCallId, "write_spec", confirmed ? "Approved in chat" : "Specification"), event: { kind: confirmed ? "approve" : "spec", rev } }, result: spec };
        });
        const { root: projectRoot, mainRoot: main } = projectRoots(cwdOf(ctx));
        const result = dataResult(file.id, file.doc, describeSpec(saved.result, rounds));
        const next = confirmed ? "Approved in chat. Implement from get_spec without another confirmation." : "Pending review. If the user explicitly approves or requests implementation in chat, call write_spec with version and chatApproval instead of asking for a click.";
        result.content.push({ type: "text", text: `${next}

${documentAdvice(projectRoot, main)}` });
        return result;
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : String(error), file);
      }
    }
  });
  pi.registerTool({
    name: "get_spec",
    label: "Studio Design",
    description: "The approved design to implement: frozen version, specification rows with their status and the project's translation rules. Read it before implementing a design and pass the relevant rows, with fileId and version, to every subagent: a prose summary does not replace them.",
    parameters: z.object({ fileId: z.string().optional().describe(FILE_ID_OPTIONAL) }),
    approval: "read",
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const file = read(ctx, params?.fileId);
      if (isResult(file)) return file;
      const spec = parseSpec(file.state.studio.get(SPEC_FILE));
      if (!spec) return errorResult("This design has no specification yet: once the user approves a version, call write_spec.", file);
      const rounds = versionsOf(savesOf(file));
      let rules = null;
      try {
        rules = JSON.parse(file.state.studio.get("studio/rules.json") ?? "{}").text ?? null;
      } catch {
      }
      const frozen = file.store.read(file.id, spec.rev);
      const result = dataResult(file.id, file.doc, { ...describeSpec(spec, rounds), boards: pageFrames(frozen).map((f3) => ({ id: f3.id, name: f3.name, width: f3.width, height: f3.height })), translationRules: rules ?? "none" });
      result.content.push({
        type: "text",
        text: `${spec.confirmed ? "Confirmed by the user." : "Pending review. Explicit chat approval or a request to implement counts: call write_spec with the chosen version, rows and chatApproval; never require another click."} Look at the frozen boards with get_screenshot and version "${spec.rev}". When done, report every row with check_spec: the work is finished only when no row is open.`
      });
      return result;
    }
  });
  pi.registerTool({
    name: "check_spec",
    label: "Studio Design",
    description: 'Report how the app matches the specification, row by row, with evidence (file:line, test, or what the image shows). Use "unverified" when you could not check it: never "met" without evidence. If the user gave you an image of the app, pass its path to show it next to the prototype. Only the user can exclude a row.',
    parameters: z.object({
      rows: z.array(z.object({ id: z.string(), status: z.enum(["met", "missing", "unverified"]), evidence: z.string().optional() })),
      screenshot: z.string().optional().describe("Path of a PNG, JPEG or WebP image of the implemented screen."),
      fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
    }),
    approval: "write",
    async execute(toolCallId, params, _signal, _onUpdate, ctx) {
      const file = read(ctx, params?.fileId);
      if (isResult(file)) return file;
      try {
        const shot = params.screenshot ? keepShot(file.store, resolvePath(cwdOf(ctx), params.screenshot)) : void 0;
        const saved = guardedUpdate(ctx, file.store, file.id, (current) => {
          const spec = parseSpec(current?.studio.get(SPEC_FILE));
          if (!current || !spec) throw new StoreError("This design has no specification yet.");
          const rows = [...spec.rows];
          for (const report of params.rows ?? []) {
            const index = rows.findIndex((row) => row.id === report.id);
            if (index < 0) throw new Error(`There is no row "${report.id}".`);
            const evidence = report.evidence?.replace(/\s+/g, " ").trim();
            if (report.status === "met" && !evidence) throw new Error(`Row ${report.id} is "met" without evidence: say where or how you checked it.`);
            rows[index] = { ...rows[index], status: report.status === "met" ? "met" : report.status === "missing" ? "missing" : "unverified", evidence };
          }
          const next = { ...spec, rows, ...shot ? { shot } : {} };
          const studio = new Map(current.studio);
          studio.set(SPEC_FILE, specText(next));
          return { state: { doc: current.doc, studio }, origin: { ...originOf(ctx, toolCallId, "check_spec", "Specification check"), event: { kind: "spec", rev: spec.rev } }, result: next };
        });
        const open = openRows(saved.result);
        const result = dataResult(file.id, file.doc, describeSpec(saved.result, versionsOf(savesOf(file))));
        result.content.push({ type: "text", text: open.length ? `Not finished: ${open.length} rows are still open (${open.map((row) => row.id).join(", ")}). Fix the missing ones; tell the user which ones you could not verify.` : "Every row is met or excluded by the user." });
        return result;
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : String(error), file);
      }
    }
  });
}
var SHOT_TYPES = /* @__PURE__ */ new Set([".png", ".jpg", ".jpeg", ".webp"]);
var MAX_SHOT_BYTES = 12 << 20;
function resolvePath(cwd, path) {
  return isAbsolute4(path) ? path : resolve4(cwd, path);
}
function keepShot(store, path) {
  const extension = extname2(path).toLowerCase();
  if (!SHOT_TYPES.has(extension) || !existsSync3(path)) throw new Error(`Not a readable image: ${path}`);
  const data = readFileSync5(path);
  if (data.length > MAX_SHOT_BYTES) throw new Error("The image is larger than 12 MB.");
  const name = `${createHash5("sha1").update(data).digest("hex").slice(0, 16)}${extension}`;
  const dir = join6(store.studioDir, "shots");
  mkdirSync6(dir, { recursive: true });
  writeFileSync4(join6(dir, name), data);
  return name;
}
export {
  studioDesignExtension as default
};
