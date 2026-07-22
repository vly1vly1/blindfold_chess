import './BinaryChoice.css';

export type BinaryChoiceProps = {
  options: readonly [string, string];
  onChoose: (value: string, timeStamp: number) => void;
  disabled?: boolean;
};

/**
 * Two full-width buttons whose positions never change, so the motor component of
 * the measured latency stays constant across trials and the numbers remain
 * comparable over months.
 */
export default function BinaryChoice({ options, onChoose, disabled }: BinaryChoiceProps) {
  return (
    <div className="binary">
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
