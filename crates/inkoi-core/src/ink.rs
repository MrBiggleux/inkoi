//! Modèle de l'encre numérique (stylet, doigt, souris).
//!
//! Les points sont stockés en coordonnées de page (indépendantes du zoom),
//! avec la pression fournie par l'API Pointer Events.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct InkPoint {
    pub x: f32,
    pub y: f32,
    /// Pression normalisée 0..=1 (0.5 quand le périphérique ne la fournit pas).
    pub p: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InkTool {
    Pen,
    Highlighter,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InkStroke {
    pub id: String,
    pub tool: InkTool,
    pub color: String,
    pub size: f32,
    pub points: Vec<InkPoint>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum PaperStyle {
    #[default]
    Blank,
    Lined,
    Grid,
    Dots,
}

/// Contenu d'une page de type carnet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct NotebookContent {
    #[serde(default)]
    pub paper: PaperStyle,
    #[serde(default)]
    pub strokes: Vec<InkStroke>,
}

/// Simplifie un tracé avec l'algorithme de Ramer-Douglas-Peucker.
///
/// Réduit fortement le volume stocké (les stylets échantillonnent à 120-240 Hz)
/// sans altérer visuellement le trait. `tolerance` est en unités de page.
pub fn simplify(points: &[InkPoint], tolerance: f32) -> Vec<InkPoint> {
    if points.len() < 3 {
        return points.to_vec();
    }
    let mut keep = vec![false; points.len()];
    keep[0] = true;
    keep[points.len() - 1] = true;
    let mut stack = vec![(0usize, points.len() - 1)];

    while let Some((start, end)) = stack.pop() {
        let (mut max_dist, mut index) = (0.0f32, start);
        for i in start + 1..end {
            let d = perpendicular_distance(points[i], points[start], points[end]);
            if d > max_dist {
                max_dist = d;
                index = i;
            }
        }
        if max_dist > tolerance {
            keep[index] = true;
            stack.push((start, index));
            stack.push((index, end));
        }
    }

    points.iter().zip(keep).filter_map(|(p, k)| k.then_some(*p)).collect()
}

fn perpendicular_distance(p: InkPoint, a: InkPoint, b: InkPoint) -> f32 {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = (dx * dx + dy * dy).sqrt();
    if len == 0.0 {
        return ((p.x - a.x).powi(2) + (p.y - a.y).powi(2)).sqrt();
    }
    ((dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len).abs()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pt(x: f32, y: f32) -> InkPoint {
        InkPoint { x, y, p: 0.5 }
    }

    #[test]
    fn straight_line_collapses_to_endpoints() {
        let line: Vec<_> = (0..100).map(|i| pt(i as f32, i as f32 * 2.0)).collect();
        let simplified = simplify(&line, 0.5);
        assert_eq!(simplified, vec![pt(0.0, 0.0), pt(99.0, 198.0)]);
    }

    #[test]
    fn corner_is_preserved() {
        let shape = vec![pt(0.0, 0.0), pt(5.0, 0.1), pt(10.0, 0.0), pt(10.0, 10.0)];
        let simplified = simplify(&shape, 0.5);
        assert_eq!(simplified, vec![pt(0.0, 0.0), pt(10.0, 0.0), pt(10.0, 10.0)]);
    }

    #[test]
    fn notebook_content_defaults() {
        let content: NotebookContent = serde_json::from_str("{}").unwrap();
        assert_eq!(content.paper, PaperStyle::Blank);
        assert!(content.strokes.is_empty());
    }
}
