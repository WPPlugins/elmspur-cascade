<?php
/**
 * Plugin Name:       Elmspur Cascade – Dropdown Redirect
 * Plugin URI:        https://elmspur.com/
 * Description:       A cascading dropdown redirect block for the WordPress block editor. Visitors pick from dependent dropdowns and are redirected to the matching URL. No form builder needed.
 * Version:           1.4.1
 * Requires at least: 6.2
 * Requires PHP:      7.4
 * Author:            Elmspur
 * Author URI:        https://elmspur.com
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       elmspur-cascade
 */

defined( 'ABSPATH' ) || exit;

/**
 * Register both blocks from their block.json files.
 * The nav variant must be registered second: its block.json references
 * the script/style handles created by the main block's registration.
 */
function crd_register_block() {
	register_block_type(
		__DIR__ . '/block.json',
		array(
			'render_callback' => 'crd_render_block',
		)
	);
	register_block_type(
		__DIR__ . '/nav/block.json',
		array(
			'render_callback' => 'crd_render_block',
		)
	);
}
add_action( 'init', 'crd_register_block' );

/**
 * Deepest level present in a menu tree (1 = flat list).
 */
function crd_tree_depth( $items, $level = 1 ) {
	$max = $level;
	foreach ( (array) $items as $item ) {
		if ( ! empty( $item['children'] ) && is_array( $item['children'] ) ) {
			$depth = crd_tree_depth( $item['children'], $level + 1 );
			if ( $depth > $max ) {
				$max = $depth;
			}
		}
	}
	return $max;
}

/**
 * Recursively sanitize a menu tree. Runs every 'url' value through
 * esc_url_raw() and drops any item whose URL sanitizes to empty (e.g.
 * javascript: URIs). Intermediate nodes (children only, no url) are kept.
 * Called after crd_menu_data so add-on saved-menu data is also covered.
 *
 * @param array $items Raw decoded menu items.
 * @return array
 */
function crd_sanitize_tree( $items ) {
	if ( ! is_array( $items ) ) {
		return array();
	}
	$out = array();
	foreach ( $items as $item ) {
		if ( ! is_array( $item ) ) {
			continue;
		}
		if ( array_key_exists( 'url', $item ) ) {
			$clean = esc_url_raw( (string) $item['url'] );
			if ( '' === $clean ) {
				continue;
			}
			$item['url'] = $clean;
		}
		if ( ! empty( $item['children'] ) ) {
			$item['children'] = crd_sanitize_tree( $item['children'] );
		}
		$out[] = $item;
	}
	return $out;
}

/**
 * Server-side render. Outputs one <select> per level actually used by the
 * menu (capped), and embeds the hierarchy as a JSON data attribute that
 * view.js reads on the front end.
 *
 * Extensibility:
 *   crd_menu_data — filter the raw JSON before rendering (the companion
 *                   add-on uses this for saved/reusable menus via the
 *                   savedMenuId attribute).
 *
 * @param array    $attributes Block attributes.
 * @param string   $content    Block inner content (unused; dynamic block).
 * @param WP_Block $block      Block instance, used to detect the nav variant.
 * @return string
 */
function crd_render_block( $attributes, $content = '', $block = null ) {
	$is_nav = $block instanceof WP_Block && 'crd/cascading-redirect-nav' === $block->name;
	$raw = isset( $attributes['menuData'] ) ? $attributes['menuData'] : '[]';
	$raw = apply_filters( 'crd_menu_data', $raw, $attributes );

	$data = json_decode( $raw, true );
	if ( ! is_array( $data ) ) {
		$data = array();
	}
	$data = crd_sanitize_tree( $data );

	// Render as many dropdowns as the menu actually uses, up to a sane
	// upper bound of 5 levels (a supportable depth for every install).
	$levels = max( 1, min( crd_tree_depth( $data ), 5 ) );

	$named_placeholders = array(
		isset( $attributes['placeholder1'] ) ? $attributes['placeholder1'] : __( 'Select a category…', 'elmspur-cascade' ),
		isset( $attributes['placeholder2'] ) ? $attributes['placeholder2'] : __( 'Select an option…', 'elmspur-cascade' ),
		isset( $attributes['placeholder3'] ) ? $attributes['placeholder3'] : __( 'Select a destination…', 'elmspur-cascade' ),
	);

	$placeholders = array();
	for ( $i = 0; $i < $levels; $i++ ) {
		$placeholders[] = isset( $named_placeholders[ $i ] ) ? $named_placeholders[ $i ] : __( 'Select…', 'elmspur-cascade' );
	}

	$auto_redirect = ! empty( $attributes['autoRedirect'] );
	$new_tab       = ! empty( $attributes['newTab'] );
	$button_label  = isset( $attributes['buttonLabel'] ) && '' !== $attributes['buttonLabel']
		? $attributes['buttonLabel']
		: __( 'Go', 'elmspur-cascade' );

	$wrapper_attributes = get_block_wrapper_attributes(
		array( 'class' => 'crd-cascade' . ( $is_nav ? ' crd-cascade--nav' : '' ) )
	);

	ob_start();
	?>
	<div <?php echo $wrapper_attributes; // phpcs:ignore WordPress.Security.EscapeOutput ?>
		data-menu="<?php echo esc_attr( wp_json_encode( $data ) ); ?>"
		data-auto="<?php echo $auto_redirect ? '1' : '0'; ?>"
		data-newtab="<?php echo $new_tab ? '1' : '0'; ?>">

		<?php foreach ( $placeholders as $level => $placeholder ) : ?>
			<select
				class="crd-level"
				data-level="<?php echo (int) $level; ?>"
				aria-label="<?php echo esc_attr( $placeholder ); ?>"
				<?php disabled( 0 !== $level ); ?>>
				<option value=""><?php echo esc_html( $placeholder ); ?></option>
			</select>
		<?php endforeach; ?>

			<?php
			// In auto-redirect mode the button is hidden (crd-go--auto); view.js
			// un-hides it as a click-to-go fallback on Safari/iOS, where an
			// automatic redirect from a <select> change is blocked.
			$go_classes = 'crd-go wp-element-button' . ( $auto_redirect ? ' crd-go--auto' : '' );
			?>
			<button type="button" class="<?php echo esc_attr( $go_classes ); ?>" disabled>
				<?php echo esc_html( $button_label ); ?>
			</button>
	</div>
	<?php
	return ob_get_clean();
}
