import './BinaryChoice.css';

export type BinaryChoiceProps = {
  /** Two or more options; more than three wrap into rows of three. */
  options: readonly string[];
  onChoose: (value: string, timeStamp: number) => void;
  disabled?: boolean;
};

/**
 * Full-width buttons whose positions never change, so the motor component of
 * the measured latency stays constant across trials and the numbers remain
 * comparable over months.
 */
export default function BinaryChoice({ options, onChoose, disabled }: BinaryChoiceProps) {
  const columns = options.length <= 3 ? options.length : 3;
  return (
    <div
      className={`binary ${options.length > 3 ? 'binary--compact' : ''}`}
      style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}
    >
      {options.map((option) => (
        <button
          key={option}
          type="button"
          className="binary__button"
          disabled={disabled}
          onPointerDown={(e) => onChoose(option, e.timeStamp)}
        >
          {option}
        </button>
      ))}
    </div>
  );
}
