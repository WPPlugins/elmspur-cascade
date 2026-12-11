<?php
// Dependencies for editor.js. WordPress reads this automatically when
// registering the block's editorScript, ensuring wp.blocks, wp.element,
// etc. are loaded before our script runs.
return array(
	'dependencies' => array(
		'wp-blocks',
		'wp-element',
		'wp-block-editor',
		'wp-components',
		'wp-i18n',
	),
	'version'      => '1.5.1',
);
