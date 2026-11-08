// WHY the local origin: the UndoManager tracks only the changes of this
// device. A change that comes from another device (unit 1.2) has another
// origin, so undo never removes it (Q-A 5.3 line 5).
export const LOCAL_ORIGIN = Symbol("x-pdf local ink change")
