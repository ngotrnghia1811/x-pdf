import type { AreaPicture } from "./capture-area"
import { BUTTON_LABEL, COMMENT_LIMIT, EXCLUDE_ATTRIBUTE, firstFit } from "./issue-model"
import { PEN_SCREEN_WIDTH, PenSketch, paintSketch } from "./pen-sketch"

// The editor of a visual issue (Q-A 2:10.3 line 4): the picture, a red pen, "Undo",
// "Clear", a required comment of 1 to 5,000 characters, "Cancel" and "Send issue".
// Closing the editor drops the report. There is no draft.

export interface IssueSend {
  comment: string
  // The picture with the strokes, as a PNG data address of 4 MB at most.
  picture: string
}

export interface IssueEditorOptions {
  picture: AreaPicture
  // Sends the report. A throw shows its text in the editor and keeps the editor open.
  send(report: IssueSend): Promise<void>
  onClose(): void
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function button(label: string, action: string, className = "bar-button"): HTMLButtonElement {
  const node = element("button", className, label)
  node.type = "button"
  node.dataset["action"] = action
  return node
}

// The picture and the strokes as one PNG at `scale` of the full size.
function mergedPng(picture: AreaPicture, sketch: PenSketch, scale: number): string {
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(picture.canvas.width * scale))
  canvas.height = Math.max(1, Math.round(picture.canvas.height * scale))
  const context = canvas.getContext("2d")
  if (!context) throw new Error("The browser gave no canvas for the picture.")
  context.drawImage(picture.canvas, 0, 0, canvas.width, canvas.height)
  paintSketch(context, sketch.strokes, canvas.width / picture.canvas.width)
  return canvas.toDataURL("image/png")
}

export function openIssueEditor(options: IssueEditorOptions): { close(): void } {
  const { picture } = options
  const sketch = new PenSketch()
  let sending = false
  let closed = false

  const dialog = element("dialog", "issue-editor")
  dialog.setAttribute(EXCLUDE_ATTRIBUTE, "true")
  dialog.dataset["noDraw"] = ""
  dialog.setAttribute("aria-label", BUTTON_LABEL)
  const title = element("h2", "issue-title", BUTTON_LABEL)
  const hint = element("p", "issue-hint", "Draw on the picture to mark the issue. Then write what is wrong.")

  const canvas = element("canvas", "issue-canvas")
  canvas.width = picture.canvas.width
  canvas.height = picture.canvas.height
  canvas.dataset["field"] = "issue-canvas"
  canvas.dataset["strokes"] = "0"
  canvas.setAttribute("aria-label", "Picture of the selected area. Draw on it to mark the issue.")
  const frame = element("div", "issue-frame")
  frame.append(canvas)
  // WHY a script and not CSS: the picture shows at the size of the screen at most. It must also fit the
  // frame and half of the window height with its own shape. The pen maps points from this box.
  const fit = (): void => {
    const natural = canvas.width / picture.ratio
    const room = Math.max(120, frame.clientWidth - 18)
    const high = Math.max(120, window.innerHeight * 0.5)
    const width = Math.max(1, Math.min(natural, room, high * (canvas.width / canvas.height)))
    canvas.style.width = `${width}px`
    canvas.style.height = `${(width * canvas.height) / canvas.width}px`
  }
  window.addEventListener("resize", fit)

  const undo = button("Undo", "issue-undo")
  const clear = button("Clear", "issue-clear")
  const tools = element("div", "issue-tools")
  tools.append(undo, clear)

  const label = element("label", "issue-comment-label")
  const labelText = element("span", "issue-label-text", "Comment (required)")
  const comment = element("textarea", "ask-input issue-comment")
  comment.rows = 3
  comment.maxLength = COMMENT_LIMIT
  comment.placeholder = "What is wrong in the picture?"
  comment.dataset["field"] = "issue-comment"
  const counter = element("span", "issue-counter")
  counter.dataset["field"] = "issue-counter"
  label.append(labelText, comment, counter)

  const problem = element("p", "issue-error")
  problem.setAttribute("role", "alert")
  problem.hidden = true

  const cancel = button("Cancel", "issue-cancel")
  const submit = button("Send issue", "issue-send", "bar-button primary")
  const buttons = element("div", "ask-buttons")
  buttons.append(cancel, submit)
  dialog.append(title, hint, frame, tools, label, problem, buttons)

  const paint = (): void => {
    const context = canvas.getContext("2d")
    if (!context) return
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.drawImage(picture.canvas, 0, 0)
    paintSketch(context, sketch.strokes, 1)
    canvas.dataset["strokes"] = String(sketch.count)
  }
  const refresh = (): void => {
    counter.textContent = `${comment.value.length} of ${COMMENT_LIMIT} characters`
    undo.disabled = sending || sketch.count === 0
    clear.disabled = sending || sketch.count === 0
    cancel.disabled = sending
    comment.disabled = sending
    submit.disabled = sending || comment.value.trim().length === 0
    submit.setAttribute("aria-busy", String(sending))
  }

  // The pen. It draws with a finger, a stylus and a mouse.
  let drawingPointer: number | null = null
  let lastX = 0
  let lastY = 0
  const pointOf = (event: PointerEvent): [number, number] => {
    const box = canvas.getBoundingClientRect()
    return [((event.clientX - box.left) * canvas.width) / box.width, ((event.clientY - box.top) * canvas.height) / box.height]
  }
  canvas.addEventListener("pointerdown", (event) => {
    if (sending || drawingPointer !== null || (event.pointerType === "mouse" && event.button !== 0)) return
    event.preventDefault()
    canvas.setPointerCapture(event.pointerId)
    drawingPointer = event.pointerId
    const box = canvas.getBoundingClientRect()
    const [x, y] = pointOf(event)
    sketch.begin(x, y, (PEN_SCREEN_WIDTH * canvas.width) / box.width)
    lastX = x
    lastY = y
    paint()
    refresh()
  })
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerId !== drawingPointer) return
    const [x, y] = pointOf(event)
    sketch.extend(x, y)
    // WHY a segment: a move adds one short piece. The full smooth line draws at pen up.
    const context = canvas.getContext("2d")
    const stroke = sketch.strokes[sketch.count - 1]
    if (context && stroke) {
      context.strokeStyle = "#ef4444"
      context.lineWidth = stroke.width
      context.lineCap = "round"
      context.lineJoin = "round"
      context.beginPath()
      context.moveTo(lastX, lastY)
      context.lineTo(x, y)
      context.stroke()
    }
    lastX = x
    lastY = y
  })
  const endStroke = (event: PointerEvent): void => {
    if (event.pointerId !== drawingPointer) return
    drawingPointer = null
    sketch.end()
    paint()
    refresh()
  }
  canvas.addEventListener("pointerup", endStroke)
  canvas.addEventListener("pointercancel", endStroke)

  undo.addEventListener("click", () => {
    sketch.undo()
    paint()
    refresh()
  })
  clear.addEventListener("click", () => {
    sketch.clear()
    paint()
    refresh()
  })
  comment.addEventListener("input", refresh)

  const close = (): void => {
    if (closed) return
    closed = true
    window.removeEventListener("resize", fit)
    if (dialog.open) dialog.close()
    dialog.remove()
    options.onClose()
  }
  cancel.addEventListener("click", close)
  // WHY: Esc closes a modal dialog by itself. It drops the report, like "Cancel".
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault()
    if (!sending) close()
  })
  dialog.addEventListener("close", () => {
    if (!closed) close()
  })

  submit.addEventListener("click", () => {
    if (sending || comment.value.trim().length === 0) return
    sending = true
    problem.hidden = true
    refresh()
    void (async () => {
      try {
        const fit = firstFit((scale) => mergedPng(picture, sketch, scale))
        if (!fit) throw new Error("The picture is larger than 4 MB, also at 1/3 of its size. Select a smaller area.")
        await options.send({ comment: comment.value.trim(), picture: fit.dataUrl })
        sending = false
        close()
      } catch (failure) {
        problem.textContent = failure instanceof Error ? failure.message : String(failure)
        problem.hidden = false
        sending = false
        refresh()
      }
    })()
  })

  document.body.append(dialog)
  dialog.showModal()
  fit()
  paint()
  refresh()
  // WHY: the iPad keyboard must not open by itself and cover the picture.
  comment.blur()
  return { close }
}
