import { Streamdown } from 'streamdown';
import { code } from '@streamdown/code';
import { createMathPlugin } from '@streamdown/math';

export interface MarkdownContentProps {
  content: string;
  className?: string;
}

const math = createMathPlugin({ singleDollarTextMath: true });
const streamdownPlugins = { code, math };

export function MarkdownContent({ content, className }: MarkdownContentProps) {
  return (
    <Streamdown
      className={className}
      mode="static"
      plugins={streamdownPlugins}
      controls={{ code: true, table: true }}
    >
      {content}
    </Streamdown>
  );
}

export default MarkdownContent;
