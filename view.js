/**
 * Cascading Redirect Dropdowns — front-end behavior.
 *
 * Reads the menu hierarchy from the block's data-menu attribute, then:
 *   Level 1 selection -> populates Level 2
 *   Level 2 selection -> populates Level 3
 *   Final selection   -> enables the Go button (or auto-redirects)
 *
 * A "final" selection is any item that has a `url` and no `children`,
 * so 2-level branches work too — the third dropdown just stays disabled.
 */
( function () {
	'use strict';

	function initCascade( root ) {
		var data;
		try {
			data = JSON.parse( root.getAttribute( 'data-menu' ) || '[]' );
		} catch ( e ) {
			data = [];
		}

		var selects = Array.prototype.slice.call( root.querySelectorAll( 'select.crd-level' ) );
		var button = root.querySelector( '.crd-go' );
		var autoRedirect = root.getAttribute( 'data-auto' ) === '1';
		var newTab = root.getAttribute( 'data-newtab' ) === '1';
		var selectedUrl = '';

		function populate( select, items ) {
			// Keep only the placeholder option, then add the new items.
			while ( select.options.length > 1 ) {
				select.remove( 1 );
			}
			( items || [] ).forEach( function ( item, i ) {
				var opt = document.createElement( 'option' );
				opt.value = String( i );
				opt.textContent = item.label || 'Option ' + ( i + 1 );
				select.appendChild( opt );
			} );
			select.selectedIndex = 0;
			select.disabled = ! ( items && items.length );
		}

		// Walk the tree down to the items available at a given level,
		// based on the selections made above it.
		function itemsAtLevel( level ) {
			var items = data;
			for ( var l = 0; l < level; l++ ) {
				var idx = selects[ l ].value;
				if ( idx === '' || ! items[ idx ] ) {
					return [];
				}
				items = items[ idx ].children || [];
			}
			return items;
		}

		function clearBelow( level ) {
			for ( var l = level + 1; l < selects.length; l++ ) {
				populate( selects[ l ], [] );
			}
		}

		function go() {
			if ( ! selectedUrl ) {
				return;
			}
			// Defence-in-depth: only navigate to safe URL schemes.
			if (
				selectedUrl.indexOf( 'https://' ) !== 0 &&
				selectedUrl.indexOf( 'http://' ) !== 0 &&
				selectedUrl.indexOf( '/' ) !== 0 &&
				selectedUrl.indexOf( '#' ) !== 0
			) {
				return;
			}
			if ( newTab ) {
				window.open( selectedUrl, '_blank', 'noopener' );
			} else {
				window.location.href = selectedUrl;
			}
		}

		selects.forEach( function ( select, level ) {
			select.addEventListener( 'change', function () {
				selectedUrl = '';
				if ( button ) {
					button.disabled = true;
				}
				clearBelow( level );

				if ( select.value === '' ) {
					return;
				}

				var item = itemsAtLevel( level )[ select.value ];
				if ( ! item ) {
					return;
				}

				var children = item.children || [];
				var hasNextLevel = children.length && level + 1 < selects.length;

				if ( hasNextLevel ) {
					populate( selects[ level + 1 ], children );
				}

				if ( item.url && ! hasNextLevel ) {
					selectedUrl = item.url;
					if ( autoRedirect ) {
						go();
					} else if ( button ) {
						button.disabled = false;
					}
				}
			} );
		} );

		if ( button ) {
			button.addEventListener( 'click', go );
		}

		// Initial state: level 1 gets the top of the tree, the rest start empty.
		populate( selects[ 0 ], data );
		clearBelow( 0 );
	}

	function init() {
		document.querySelectorAll( '.crd-cascade' ).forEach( initCascade );
	}

	if ( document.readyState === 'loading' ) {
		document.addEventListener( 'DOMContentLoaded', init );
	} else {
		init();
	}
} )();
