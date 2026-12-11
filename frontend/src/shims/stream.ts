// Node's `stream` for the browser build, only as far as Mesh's dependencies
// need it to load: they subclass these classes at load time (cbor's NoFilter,
// hash-base). The app never streams data, so the streaming methods fail
// loudly instead of pretending to work.

import { EventEmitter } from "./events";

const unsupported = (what: string) => () => {
  throw new Error(`stream.${what} is not available in the browser build of Ripman`);
};

export class Stream extends EventEmitter {
  pipe = unsupported("pipe");
}
export class Readable extends Stream {
  push = unsupported("push");
  read = unsupported("read");
}
export class Writable extends Stream {
  write = unsupported("write");
  end = unsupported("end");
}
export class Duplex extends Readable {
  write = unsupported("write");
  end = unsupported("end");
}
export class Transform extends Duplex {}
export class PassThrough extends Transform {}

export default Stream;
