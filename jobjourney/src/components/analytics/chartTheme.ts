import { useTheme } from "../../contexts/ThemeContext";

const LIGHT_COLORS = ['#9ba4bd', '#5265f6', '#f4ac49', '#9463e6', '#12ad95', '#ef6b7d', '#c8cee2'];
const DARK_COLORS = ['#a6b4ce', '#7f90ff', '#ffc16c', '#b48df9', '#47d9be', '#ff8594', '#697897'];

/** Recharts styling derived from the active theme, shared by every analytics card. */
export function useChartTheme() {
  const { theme } = useTheme();
  const isDarkMode = theme === 'dark';

  return {
    isDarkMode,
    colors: isDarkMode ? DARK_COLORS : LIGHT_COLORS,
    axisStyle: { fill: isDarkMode ? '#a3aec7' : '#606b81' },
    gridColor: isDarkMode ? '#2b344d' : '#edf0f7',
    tooltipStyle: {
      borderRadius: '12px',
      border: 'none',
      boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
      backgroundColor: isDarkMode ? '#0f172a' : '#ffffff',
      color: isDarkMode ? '#f8fafc' : '#1e293b',
    },
    tooltipItemStyle: { color: isDarkMode ? '#f8fafc' : '#1e293b' },
    tooltipCursorFill: isDarkMode ? '#1e293b' : '#f8fafc',
  };
}
