import { useEffect, useRef } from 'react';

type Props = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
};

const commands = [
  { label: 'Đậm', command: 'bold', icon: 'B' },
  { label: 'Nghiêng', command: 'italic', icon: 'I' },
  { label: 'Gạch chân', command: 'underline', icon: 'U' },
  { label: 'Căn trái', command: 'justifyLeft', icon: '≡' },
  { label: 'Căn giữa', command: 'justifyCenter', icon: '☰' },
  { label: 'Căn đều', command: 'justifyFull', icon: '▤' },
  { label: 'Trích dẫn', command: 'formatBlock', value: 'blockquote', icon: '❝' },
  { label: 'Tiêu đề 2', command: 'formatBlock', value: 'h2', icon: 'H2' },
  { label: 'Tiêu đề 3', command: 'formatBlock', value: 'h3', icon: 'H3' },
  { label: 'Đoạn văn', command: 'formatBlock', value: 'p', icon: '¶' },
];

export default function RichTextEditor({ value, onChange, disabled = false }: Props) {
  const editorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (editorRef.current && editorRef.current.innerHTML !== value) {
      editorRef.current.innerHTML = value;
    }
  }, [value]);

  function run(command: string, argument?: string) {
    editorRef.current?.focus();
    document.execCommand(command, false, argument);
    if (editorRef.current) onChange(editorRef.current.innerHTML);
  }

  return (
    <div className="rich-editor">
      <div className="rich-editor-toolbar" role="toolbar" aria-label="Định dạng nội dung">
        {commands.map((item) => (
          <button
            aria-label={item.label}
            disabled={disabled}
            key={item.label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => run(item.command, item.value)}
            title={item.label}
            type="button"
          >
            {item.icon}
          </button>
        ))}
        <button
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run('insertUnorderedList')}
          title="Danh sách"
          type="button"
        >• List</button>
        <button
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run('insertOrderedList')}
          title="Danh sách đánh số"
          type="button"
        >1. List</button>
        <label className="rich-editor-color-control" title="Màu chữ">
          <span>Màu chữ</span>
          <input
            aria-label="Chọn màu chữ"
            disabled={disabled}
            onChange={(event) => run('foreColor', event.target.value)}
            onMouseDown={(event) => event.preventDefault()}
            type="color"
            defaultValue="#ffffff"
          />
        </label>
        <label className="rich-editor-color-control" title="Màu nền chữ">
          <span>Nền chữ</span>
          <input
            aria-label="Chọn màu nền chữ"
            disabled={disabled}
            onChange={(event) => run('hiliteColor', event.target.value)}
            onMouseDown={(event) => event.preventDefault()}
            type="color"
            defaultValue="#4b5563"
          />
        </label>
      </div>
      <div
        aria-label="Nội dung chương"
        className="rich-editor-surface"
        contentEditable={!disabled}
        onInput={(event) => onChange(event.currentTarget.innerHTML)}
        ref={editorRef}
        role="textbox"
        suppressContentEditableWarning
        aria-multiline="true"
      />
      <p className="rich-editor-help">Có thể định dạng tiêu đề, đoạn văn, căn lề, in đậm, in nghiêng, trích dẫn, danh sách, màu chữ và màu nền chữ.</p>
    </div>
  );
}
